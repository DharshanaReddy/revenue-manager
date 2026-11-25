import { and, eq } from 'drizzle-orm';
import { localDate } from '@stowly/core';
import type { StorageConnector } from '@stowly/connectors';
import { s, withOrg, type RecStatus, type RootDb } from '@stowly/db';
import { actorId, log, openTask, requireRole, transition, WorkflowError, type Actor, type Ctx, type Rec } from './base.ts';
import { queueCorrection } from './notices.ts';

/** Before a notice: cancel. After a notice: revert and send a correction. `from` is the real stage when the item is held. */
export async function cancelOrCorrect(c: Ctx, rec: Rec, from: RecStatus = rec.status): Promise<void> {
  if (from === 'approved' || from === 'edited' || from === 'awaiting_mail_confirmation') {
    await transition(c, rec, 'cancelled', { heldFrom: null });
    if (rec.noticeId) {
      const left = (await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.noticeId, rec.noticeId))).filter(r => r.status === 'approved' || r.status === 'edited' || r.status === 'awaiting_mail_confirmation' || r.status === 'held');
      if (from === 'awaiting_mail_confirmation') {
        // The letter lists every unit, so the rest need a fresh letter.
        await c.o.tx.update(s.notice).set({ status: 'superseded' }).where(and(eq(s.notice.id, rec.noticeId), eq(s.notice.status, 'awaiting_mail')));
        await c.o.tx.update(s.manualTask).set({ status: 'cancelled' }).where(eq(s.manualTask.dedupeKey, `mail:${rec.noticeId}`));
        for (const r of left) if (r.status === 'awaiting_mail_confirmation') await transition(c, r, 'approved', { noticeId: null, effectiveDate: null, noticeScheduledAt: c.now });
      } else if (!left.length) await c.o.tx.update(s.notice).set({ status: 'superseded' }).where(and(eq(s.notice.id, rec.noticeId), eq(s.notice.status, 'queued')));
    }
    return;
  }
  await transition(c, rec, 'reverted', { heldFrom: null });
  await c.o.tx.update(s.manualTask).set({ status: 'cancelled' }).where(and(eq(s.manualTask.dedupeKey, `apply:${rec.id}`), eq(s.manualTask.status, 'open')));
  await queueCorrection(c, rec);
}

export type RevertResult = 'cancelled' | 'reverted' | 'manual_restore' | 'already';
export async function revert(db: RootDb, orgId: string, actor: Actor, recId: string, connector: StorageConnector, now: Date, opts: { sendCorrection?: boolean } = {}): Promise<RevertResult> {
  const scoped = <T>(fn: (c: Ctx) => Promise<T>) => withOrg(db, orgId, o => fn({ o, actor, now }));
  const step = await scoped(async (c): Promise<RevertResult | { leaseExternalId: string; rec: Rec; on: string }> => {
    await requireRole(c, 'manager');
    const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, recId));
    if (!rec) throw new WorkflowError('NOT_FOUND', 'Recommendation not found');
    if (rec.status === 'cancelled' || rec.status === 'reverted') return 'already';
    if (rec.status !== 'applied') {
      const from = rec.status === 'held' ? rec.heldFrom! : rec.status;
      if (!['approved', 'edited', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'apply_failed'].includes(from)) throw new WorkflowError('CONFLICT', `An increase that is ${rec.status} cannot be reverted`);
      await cancelOrCorrect(c, rec, from);
      return from === 'approved' || from === 'edited' || from === 'awaiting_mail_confirmation' ? 'cancelled' : 'reverted';
    }
    const [lease] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, rec.leaseId));
    const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
    if (lease!.currentRent !== rec.proposedRent) throw new WorkflowError('CONFLICT', 'The rent has changed again since this increase; check it before restoring');
    if (!connector.capabilities().canWriteTenantRent || !connector.writeTenantRent) {
      await openTask(c, { kind: 'restore_rent', recommendationId: rec.id, dedupeKey: `restore:${rec.id}`, detail: { restoreTo: rec.currentRent, sendCorrection: !!opts.sendCorrection } });
      return 'manual_restore';
    }
    return { leaseExternalId: lease!.externalId, rec, on: localDate(now, site!.timeZone) };
  });
  if (typeof step === 'string') return step;
  await connector.writeTenantRent!({ leaseId: step.leaseExternalId, newRent: step.rec.currentRent, effectiveDate: step.on, idempotencyKey: `revert:${recId}` });
  await scoped(c => finishRestore(c, recId, step.on, !!opts.sendCorrection));
  return 'reverted';
}
async function finishRestore(c: Ctx, recId: string, on: string, sendCorrection: boolean): Promise<void> {
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, recId));
  if (rec!.status === 'reverted') return;
  await transition(c, rec!, 'reverted');
  await c.o.tx.insert(s.rateHistory).values({ orgId: c.o.orgId, leaseId: rec!.leaseId, oldRent: rec!.proposedRent, newRent: rec!.currentRent, effectiveDate: on, source: 'this_product' }).onConflictDoNothing();
  await c.o.tx.update(s.lease).set({ currentRent: rec!.currentRent }).where(eq(s.lease.id, rec!.leaseId));
  if (sendCorrection) await queueCorrection(c, rec!);
}
export async function confirmManualRestore(c: Ctx, recId: string): Promise<void> {
  await requireRole(c, 'manager');
  const [task] = await c.o.tx.select().from(s.manualTask).where(and(eq(s.manualTask.dedupeKey, `restore:${recId}`), eq(s.manualTask.status, 'open')));
  if (!task) throw new WorkflowError('CONFLICT', 'There is no open restore task');
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, recId));
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec!.siteId));
  if (rec!.status === 'applied') await finishRestore(c, recId, localDate(c.now, site!.timeZone), !!(task.detail as { sendCorrection?: boolean } | null)?.sendCorrection);
  await c.o.tx.update(s.manualTask).set({ status: 'done', doneAt: c.now, doneBy: actorId(c.actor) }).where(eq(s.manualTask.id, task.id));
  await log(c, 'task.restore_confirmed', 'recommendation', recId);
}
