import { and, eq } from 'drizzle-orm';
import { audit, s, type OrgDb, type RecStatus, type Role } from '@stowly/db';
import { emit } from '@stowly/events';

export type Actor = { kind: 'user'; userId: string } | { kind: 'system' };
export interface Ctx { o: OrgDb; actor: Actor; now: Date }
export const actorId = (a: Actor): string => (a.kind === 'user' ? a.userId : 'system');

export type WorkflowErrorCode = 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT' | 'INVALID' | 'NOT_READY' | 'PAUSED';
export class WorkflowError extends Error {
  override name = 'WorkflowError';
  readonly code: WorkflowErrorCode;
  readonly data?: unknown;
  constructor(code: WorkflowErrorCode, message: string, data?: unknown) { super(message); this.code = code; this.data = data; }
}
/** Checks by name, not class: bundlers can load two copies of this module, and instanceof fails across copies. */
export const isWorkflowError = (e: unknown): e is WorkflowError => e instanceof Error && e.name === 'WorkflowError' && 'code' in e;

const RANK: Record<Role, number> = { viewer: 0, manager: 1, owner: 2 };
/** Role comes from the database inside the organization's transaction, never from the caller. */
export async function requireRole(c: Ctx, min: Role): Promise<void> {
  if (c.actor.kind === 'system') return;
  const [m] = await c.o.tx.select().from(s.membership).where(eq(s.membership.userId, c.actor.userId));
  if (!m || RANK[m.role] < RANK[min]) throw new WorkflowError('FORBIDDEN', `This needs the ${min} role`);
}
export const log = (c: Ctx, action: string, entity: string, entityId: string, before?: unknown, after?: unknown) =>
  audit(c.o, { actor: actorId(c.actor), action, entity, entityId, before, after, at: c.now });

/** The only list of allowed status changes. */
export const TRANSITIONS: Record<RecStatus, readonly RecStatus[]> = {
  draft: ['pending_approval', 'invalidated'],
  pending_approval: ['approved', 'edited', 'rejected', 'expired', 'invalidated'],
  approved: ['notice_sent', 'awaiting_mail_confirmation', 'notice_failed', 'held', 'invalidated', 'cancelled'],
  edited: ['notice_sent', 'awaiting_mail_confirmation', 'notice_failed', 'held', 'invalidated', 'cancelled'],
  awaiting_mail_confirmation: ['notice_sent', 'approved', 'held', 'invalidated', 'cancelled'],
  notice_sent: ['applied', 'apply_failed', 'awaiting_manual_apply', 'notice_failed', 'held', 'invalidated', 'reverted'],
  awaiting_manual_apply: ['applied', 'held', 'invalidated', 'reverted'],
  apply_failed: ['applied', 'awaiting_manual_apply', 'invalidated', 'reverted'],
  held: ['approved', 'edited', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'invalidated', 'cancelled', 'reverted'],
  applied: ['reverted'],
  deferred: ['invalidated'],
  rejected: [], expired: [], invalidated: [], notice_failed: [], cancelled: [], reverted: [],
};
export const canTransition = (from: RecStatus, to: RecStatus): boolean => TRANSITIONS[from].includes(to);

export type Rec = typeof s.recommendation.$inferSelect;
/** Conditional update: if another actor moved the row first, nothing is written and this throws CONFLICT. */
export async function transition(c: Ctx, rec: Pick<Rec, 'id' | 'status'>, to: RecStatus, set: Partial<typeof s.recommendation.$inferInsert> = {}): Promise<Rec> {
  if (!canTransition(rec.status, to)) throw new WorkflowError('CONFLICT', `Cannot go from ${rec.status} to ${to}`);
  const [row] = await c.o.tx.update(s.recommendation).set({ ...set, status: to })
    .where(and(eq(s.recommendation.id, rec.id), eq(s.recommendation.status, rec.status))).returning();
  if (!row) throw new WorkflowError('CONFLICT', 'This recommendation was changed by someone else');
  await log(c, `recommendation.${to}`, 'recommendation', rec.id, { status: rec.status }, { status: to, proposedRent: row.proposedRent, reason: row.statusReason });
  if (to === 'notice_sent' || to === 'applied' || to === 'reverted') await emitFor(c, row, to);
  // An undone or cancelled increase settles any open "outside signal" review for it.
  if (to === 'reverted' || to === 'cancelled' || to === 'invalidated') await c.o.tx.update(s.manualTask).set({ status: 'done', doneBy: actorId(c.actor), doneAt: c.now })
    .where(and(eq(s.manualTask.recommendationId, row.id), eq(s.manualTask.kind, 'review_signal'), eq(s.manualTask.status, 'open')));
  return row;
}
/** Hand-off events, in the same transaction as the change. IDs, unit labels and amounts only. */
async function emitFor(c: Ctx, r: Rec, to: 'notice_sent' | 'applied' | 'reverted'): Promise<void> {
  const [x] = await c.o.tx.select({ unit: s.unit, lease: s.lease, tenant: s.tenant, org: s.organization }).from(s.unit)
    .innerJoin(s.lease, eq(s.lease.id, r.leaseId)).innerJoin(s.tenant, eq(s.tenant.id, r.tenantId)).innerJoin(s.organization, eq(s.organization.id, c.o.orgId))
    .where(eq(s.unit.id, r.unitId));
  if (!x) return;
  const base = { recommendationId: r.id, siteId: r.siteId, unitId: x.unit.externalId, unitLabel: x.unit.label, leaseId: x.lease.externalId, tenantId: x.tenant.externalId, currency: x.org.currency };
  const opts = { now: c.now, dedupeKey: `${to}:${r.id}` };
  if (to === 'notice_sent') {
    await emit(c.o, 'revenue.increase_notice_sent', { ...base, currentRent: r.currentRent, newRent: r.proposedRent, effectiveDate: r.effectiveDate!, riskBand: r.riskBand }, opts);
    if (r.riskBand === 'high') {
      await emit(c.o, 'revenue.tenant_at_risk_after_increase', { ...base, newRent: r.proposedRent, effectiveDate: r.effectiveDate!, riskScore: r.riskScore }, { ...opts, dedupeKey: `at_risk:${r.id}` });
    }
  } else if (to === 'applied') await emit(c.o, 'revenue.increase_applied', { ...base, oldRent: r.currentRent, newRent: r.proposedRent, effectiveDate: r.effectiveDate! }, opts);
  else await emit(c.o, 'revenue.increase_reverted', { ...base, restoredRent: r.currentRent }, opts);
}
export async function openTask(c: Ctx, t: Omit<typeof s.manualTask.$inferInsert, 'orgId'>): Promise<void> {
  await c.o.tx.insert(s.manualTask).values({ ...t, orgId: c.o.orgId }).onConflictDoNothing();
}
export async function getOrg(c: Ctx) {
  const [org] = await c.o.tx.select().from(s.organization);
  if (!org) throw new WorkflowError('NOT_FOUND', 'Organization not found');
  return org;
}
