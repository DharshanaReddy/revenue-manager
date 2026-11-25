import { and, eq, inArray } from 'drizzle-orm';
import { exponentOf, localDate } from '@stowly/core';
import { toCsv, type StorageConnector } from '@stowly/connectors';
import { lockOrg, s, withOrg, type RootDb } from '@stowly/db';
import { actorId, getOrg, log, openTask, requireRole, transition, WorkflowError, type Ctx, type Rec } from './base.ts';
import { backoff, MAX_ATTEMPTS, revalidate } from './notices.ts';

export async function markApplied(c: Ctx, rec: Rec, on?: string): Promise<void> {
  await transition(c, rec, 'applied', { appliedAt: c.now });
  await c.o.tx.insert(s.rateHistory).values({ orgId: c.o.orgId, leaseId: rec.leaseId, oldRent: rec.currentRent, newRent: rec.proposedRent, effectiveDate: on ?? rec.effectiveDate!, source: 'this_product' }).onConflictDoNothing();
  await c.o.tx.update(s.lease).set({ currentRent: rec.proposedRent }).where(eq(s.lease.id, rec.leaseId));
  await c.o.tx.update(s.manualTask).set({ status: 'done', doneAt: c.now, doneBy: actorId(c.actor) }).where(and(eq(s.manualTask.dedupeKey, `apply:${rec.id}`), eq(s.manualTask.status, 'open')));
}

/** Never applies before the effective date, without a successful notice, or on data older than 48 hours. */
export async function applyDue(db: RootDb, orgId: string, connector: StorageConnector, now: Date): Promise<{ applied: number; manual: number; failed: number; invalidated: number }> {
  const out = { applied: 0, manual: 0, failed: 0, invalidated: 0 };
  const scoped = <T>(fn: (c: Ctx) => Promise<T>) => withOrg(db, orgId, o => fn({ o, actor: { kind: 'system' }, now }));
  const ids = await scoped(async c => (await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'notice_sent'))).map(r => r.id).sort());
  for (const id of ids) {
    const claim = await scoped(c => claimApply(c, id, connector));
    if (claim === 'invalidated') out.invalidated++;
    else if (claim === 'manual') out.manual++;
    else if (claim === 'already') out.applied++;
    else if (claim) {
      let error: string | null = null;
      try { await connector.writeTenantRent!({ leaseId: claim.leaseExternalId, newRent: claim.newRent, effectiveDate: claim.on, idempotencyKey: `apply:${id}` }); } catch (e) { error = e instanceof Error ? e.name : 'Error'; }
      const r = await scoped(c => recordApply(c, id, claim.on, error));
      if (r === 'applied') out.applied++; else if (r === 'failed') out.failed++;
    }
  }
  return out;
}
async function claimApply(c: Ctx, id: string, connector: StorageConnector) {
  await lockOrg(c.o, 'apply');
  if ((await getOrg(c)).paused) return null;
  const [rec] = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.id, id), eq(s.recommendation.status, 'notice_sent')));
  if (!rec || (rec.nextAttemptAt && rec.nextAttemptAt > c.now)) return null;
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  const today = localDate(c.now, site!.timeZone);
  if (rec.effectiveDate! > today) return null;
  const [n] = await c.o.tx.select().from(s.notice).where(eq(s.notice.id, rec.noticeId!));
  if (!n || (n.status !== 'accepted' && n.status !== 'mailed')) { await transition(c, rec, 'invalidated', { statusReason: 'NO_SUCCESSFUL_NOTICE' }); return 'invalidated' as const; }
  const [cur] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, rec.leaseId));
  // The write landed but recording it did not (or the operator did it): fresh data already shows the new rent.
  if (cur!.currentRent === rec.proposedRent) { await markApplied(c, rec, today); return 'already' as const; }
  const v = await revalidate(c, rec);
  if (!v.ok) {
    if (v.kind === 'invalid') { await transition(c, rec, 'invalidated', { statusReason: v.reason }); return 'invalidated' as const; }
    if (rec.effectiveDate! < today) { await transition(c, rec, 'invalidated', { statusReason: 'NEW_NOTICE_REQUIRED' }); return 'invalidated' as const; }
    await openTask(c, { kind: 'fresh_data', dedupeKey: `${v.reason}:${rec.siteId}:${today}`, recommendationId: rec.id, detail: { reason: v.reason, siteId: rec.siteId } });
    return null;
  }
  if (!connector.capabilities().canWriteTenantRent || !connector.writeTenantRent) {
    await transition(c, rec, 'awaiting_manual_apply');
    await openTask(c, { kind: 'apply_rent', recommendationId: id, dedupeKey: `apply:${id}` });
    return 'manual' as const;
  }
  const attempts = rec.applyAttempts + 1;
  await c.o.tx.update(s.recommendation).set({ applyAttempts: attempts, nextAttemptAt: backoff(c.now, attempts) }).where(eq(s.recommendation.id, id));
  const [lease] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, rec.leaseId));
  // A late apply starts today; it is never backdated.
  return { leaseExternalId: lease!.externalId, newRent: rec.proposedRent, on: today };
}
async function recordApply(c: Ctx, id: string, on: string, error: string | null): Promise<'applied' | 'failed' | 'retry'> {
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, id));
  if (!error) {
    if (rec!.status === 'notice_sent') { await markApplied(c, rec!, on); return 'applied'; }
    // Paused, reverted or bounced while the write was in flight: the rent really changed, so ask for it to be restored.
    await openTask(c, { kind: 'restore_rent', recommendationId: id, dedupeKey: `restore:${id}`, detail: { reason: 'CHANGED_DURING_WRITE', restoreTo: rec!.currentRent } });
    await log(c, 'alert.restore_needed', 'recommendation', id);
    return 'failed';
  }
  if (rec!.status === 'notice_sent' && rec!.applyAttempts >= MAX_ATTEMPTS) {
    await transition(c, rec!, 'apply_failed', { statusReason: error });
    await log(c, 'alert.apply_failed', 'recommendation', id, undefined, { error });
    await openTask(c, { kind: 'apply_rent', recommendationId: id, dedupeKey: `apply:${id}` });
    return 'failed';
  }
  return 'retry';
}

/** The operator confirms they changed the rent in their own system. */
export async function confirmManualApply(c: Ctx, recId: string): Promise<void> {
  await requireRole(c, 'manager');
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, recId));
  if (!rec) throw new WorkflowError('NOT_FOUND', 'Recommendation not found');
  if (rec.status === 'applied') return;
  if (rec.status !== 'awaiting_manual_apply' && rec.status !== 'apply_failed') throw new WorkflowError('CONFLICT', `This increase is ${rec.status}`);
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  await markApplied(c, rec, localDate(c.now, site!.timeZone));
}
/** Export for manual changes. IDs and unit labels only. */
export async function manualApplyCsv(c: Ctx): Promise<string> {
  await requireRole(c, 'manager');
  const org = await getOrg(c), exp = exponentOf(org.currency);
  const dec = (n: number) => { const t = String(n).padStart(exp + 1, '0'); return exp ? `${t.slice(0, -exp)}.${t.slice(-exp)}` : t; };
  const rows = await c.o.tx.select({ r: s.recommendation, l: s.lease, u: s.unit, x: s.site }).from(s.recommendation)
    .innerJoin(s.lease, eq(s.lease.id, s.recommendation.leaseId)).innerJoin(s.unit, eq(s.unit.id, s.recommendation.unitId)).innerJoin(s.site, eq(s.site.id, s.recommendation.siteId))
    .where(inArray(s.recommendation.status, ['awaiting_manual_apply', 'apply_failed']));
  return toCsv(rows.map(({ r, l, u, x }) => ({ site_id: x.externalId, lease_id: l.externalId, unit_label: u.label, current_rent: dec(r.currentRent), new_rent: dec(r.proposedRent), effective_date: r.effectiveDate! })));
}
