import { and, eq, inArray } from 'drizzle-orm';
import { ev, s, type RecStatus } from '@stowly/db';
import type { ParsedInbound } from '@stowly/events';
import { log, openTask, requireRole, transition, WorkflowError, type Ctx } from './base.ts';

type Accepted = Extract<ParsedInbound, { ok: true }>;
const SIGNAL_DAYS = 90;
const KIND = { 'tenant.became_delinquent': 'delinquent', 'tenant.move_out_requested': 'move_out_requested', 'tenant.complaint_logged': 'complaint_logged' } as const;
const REASON = { delinquent: 'TENANT_DELINQUENT', move_out_requested: 'MOVE_OUT_REQUESTED', complaint_logged: 'COMPLAINT_LOGGED' } as const;
/** Not yet noticed: safe to drop. */
const BEFORE_NOTICE: RecStatus[] = ['draft', 'pending_approval', 'approved', 'edited'];
/** The tenant may already have the letter: a person decides (D33). */
const AFTER_NOTICE: RecStatus[] = ['awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'apply_failed', 'held'];

export interface InboundResult { status: 'accepted' | 'duplicate'; matched?: boolean; dropped?: number; flagged?: number }

/**
 * Applies one validated inbound event, once (its ID is the idempotency key, recorded in the same transaction).
 * Tenant signals: increases not yet noticed are dropped with a visible reason; noticed ones get a review task
 * for the owner (undo with a correction notice, or keep). The tenant counts as high risk, or excluded for arrears,
 * in plans for 90 days.
 */
export async function consumeInbound(c: Ctx, e: Accepted): Promise<InboundResult> {
  const [row] = await c.o.tx.insert(ev.inboundEvent).values({ orgId: c.o.orgId, eventId: e.id, type: e.type, payload: e.data as object, receivedAt: c.now }).onConflictDoNothing().returning();
  if (!row) return { status: 'duplicate' };
  let result: InboundResult = { status: 'accepted' };
  if (e.type in KIND) {
    const kind = KIND[e.type as keyof typeof KIND];
    const { tenantId } = e.data as { tenantId: string };
    const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.externalId, tenantId));
    if (!tenant) result = { status: 'accepted', matched: false };
    else {
      await c.o.tx.insert(ev.tenantSignal).values({ orgId: c.o.orgId, tenantId: tenant.id, kind, source: e.type, at: c.now, until: new Date(c.now.getTime() + SIGNAL_DAYS * 86_400_000) });
      const recs = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.tenantId, tenant.id), inArray(s.recommendation.status, [...BEFORE_NOTICE, ...AFTER_NOTICE])));
      let dropped = 0, flagged = 0;
      for (const r of recs) {
        if (BEFORE_NOTICE.includes(r.status)) { await transition(c, r, 'invalidated', { statusReason: REASON[kind] }); dropped++; }
        else { await openTask(c, { kind: 'review_signal', recommendationId: r.id, dedupeKey: `signal:${kind}:${r.id}`, detail: { signal: kind, eventId: row.id } }); flagged++; }
      }
      result = { status: 'accepted', matched: true, dropped, flagged };
    }
  }
  await c.o.tx.update(ev.inboundEvent).set({ result }).where(eq(ev.inboundEvent.id, row.id));
  await log(c, 'event.received', 'inbound_event', row.id, undefined, { type: e.type, ...result });
  return result;
}

/** The owner's answer to a review task: keep the noticed increase. (Undo goes through revert, with a correction notice.) */
export async function keepAfterSignal(c: Ctx, taskId: string): Promise<void> {
  await requireRole(c, 'manager');
  const [t] = await c.o.tx.update(s.manualTask).set({ status: 'done', doneBy: c.actor.kind === 'user' ? c.actor.userId : 'system', doneAt: c.now })
    .where(and(eq(s.manualTask.id, taskId), eq(s.manualTask.kind, 'review_signal'), eq(s.manualTask.status, 'open'))).returning();
  if (!t) throw new WorkflowError('NOT_FOUND', 'That review is already done');
  await log(c, 'signal.kept', 'recommendation', t.recommendationId ?? '', undefined, { taskId });
}
