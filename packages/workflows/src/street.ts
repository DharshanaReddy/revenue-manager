import { and, asc, eq, inArray, lte } from 'drizzle-orm';
import { addDays, defaultBand, formatMoney, isoWeek, localDate, priceStreetRate, STREET_VERSION, type StreetReason } from '@stowly/core';
import { ev, lockOrg, s, withOrg, type RootDb, type StreetStatus } from '@stowly/db';
import type { StorageConnector } from '@stowly/connectors';
import { actorId, getOrg, log, openTask, requireRole, WorkflowError, type Ctx } from './base.ts';
import { loadSettings, updateSettings } from './setup.ts';
import { freshCompetitorPrices } from './competitors.ts';

/**
 * Street rates (D39-D41): weekly suggestions per unit type per site, decided by a person, applied through
 * the connector or as a manual task, and compared afterwards with unit types that didn't change.
 */
type StreetRec = typeof s.streetRecommendation.$inferSelect;
const REASON_TEXT: Record<StreetReason, string> = {
  HIGH_OCCUPANCY: 'it is nearly full', LOW_OCCUPANCY: 'it has a lot of space', FILLING_UP: 'it filled up over the last four weeks', EMPTYING: 'it emptied over the last four weeks',
  LONG_VACANCY: 'empty units have sat for over two months', QUICK_LETTING: 'empty units let quickly', MORE_ENQUIRIES: 'enquiries are up', FEWER_ENQUIRIES: 'enquiries are down',
  ABOVE_COMPETITORS: 'it is more than 10% above the competitor prices you entered', BELOW_COMPETITORS: 'it is more than 10% below the competitor prices you entered',
  CAPPED_WEEKLY: 'limited by your weekly limit', AT_MIN: 'held at your minimum', AT_MAX: 'held at your maximum',
};

/** Owner only. Switches suggestions on and sets the ±15% default band for any unit type without limits (D40). */
export async function enableStreetPricing(c: Ctx): Promise<number> {
  await requireRole(c, 'owner');
  await updateSettings(c, { street_pricing_enabled: true });
  const have = new Set((await c.o.tx.select().from(s.streetRateLimit)).map(l => l.unitTypeId));
  let n = 0;
  for (const t of await c.o.tx.select().from(s.unitType)) {
    if (have.has(t.id) || !t.streetRate) continue;
    await c.o.tx.insert(s.streetRateLimit).values({ orgId: c.o.orgId, unitTypeId: t.id, ...defaultBand(t.streetRate), source: 'default', setBy: actorId(c.actor), setAt: c.now });
    n++;
  }
  await log(c, 'street.enabled', 'organization', c.o.orgId, undefined, { defaultLimits: n });
  return n;
}
export async function setStreetLimits(c: Ctx, unitTypeId: string, min: number, max: number): Promise<void> {
  await requireRole(c, 'owner');
  if (!Number.isSafeInteger(min) || !Number.isSafeInteger(max) || min <= 0 || min > max) throw new WorkflowError('INVALID', 'The minimum must be above zero and not above the maximum');
  const [t] = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.id, unitTypeId));
  if (!t) throw new WorkflowError('NOT_FOUND', 'Unit type not found');
  const row = { orgId: c.o.orgId, unitTypeId, min, max, source: 'owner' as const, setBy: actorId(c.actor), setAt: c.now };
  await c.o.tx.insert(s.streetRateLimit).values(row).onConflictDoUpdate({ target: [s.streetRateLimit.orgId, s.streetRateLimit.unitTypeId], set: row });
  await log(c, 'street.limits_set', 'unit_type', unitTypeId, undefined, { min, max });
}

/** The signals for every unit type, from stored data only (D41). Read-only. */
export async function streetSignals(c: Ctx) {
  const { tx } = c.o;
  const sites = new Map((await tx.select().from(s.site)).map(x => [x.id, x]));
  const units = await tx.select().from(s.unit);
  const snaps = await tx.select().from(s.occupancySnapshot).orderBy(asc(s.occupancySnapshot.day));
  const limits = new Map((await tx.select().from(s.streetRateLimit)).map(l => [l.unitTypeId, l]));
  const comp = await freshCompetitorPrices(c);
  const enquiries = (await tx.select().from(ev.inboundEvent).where(eq(ev.inboundEvent.type, 'sales.enquiry_volume'))).map(e => e.payload as { siteId?: string; unitType?: string; periodEnd: string; enquiries: number });
  return (await tx.select().from(s.unitType)).map(t => {
    const site = sites.get(t.siteId)!, today = localDate(c.now, site.timeZone);
    const mine = units.filter(u => u.unitTypeId === t.id && u.status !== 'out_of_service');
    const occupied = mine.filter(u => u.status === 'occupied').length;
    // About four weeks ago: the latest snapshot between 21 and 35 days back.
    const old = snaps.filter(x => x.unitTypeId === t.id && x.day <= addDays(today, -21) && x.day >= addDays(today, -35)).at(-1) ?? null;
    const vacantDays = mine.filter(u => u.status === 'vacant' && u.statusSince).map(u => (Date.parse(today) - Date.parse(u.statusSince!)) / 86_400_000);
    const forType = enquiries.filter(e => (!e.siteId || e.siteId === site.externalId) && (!e.unitType || e.unitType === t.label));
    const inWindow = (from: string, to: string) => forType.filter(e => e.periodEnd > from && e.periodEnd <= to).reduce((a, e) => a + e.enquiries, 0);
    const hasEnq = forType.length > 0;
    const lim = limits.get(t.id);
    return {
      unitType: t, site, today, occupied, rentable: mine.length, before: old ? { occupied: old.occupied, rentable: old.rentable } : null,
      avgDaysVacant: vacantDays.length ? Math.round(vacantDays.reduce((a, b) => a + b, 0) / vacantDays.length) : null,
      enquiries: hasEnq ? { last30: inWindow(addDays(today, -30), today), prior30: inWindow(addDays(today, -60), addDays(today, -30)) } : null,
      limits: lim ?? null,
      competitors: (comp.get(t.id) ?? []).map(x => x.price),
    };
  });
}

/** The weekly street-rate plan. Once per week unless asked for again; replaces suggestions still waiting. */
export async function startStreetPlan(c: Ctx, trigger: 'schedule' | 'manual'): Promise<{ created: number; period: string } | null> {
  await requireRole(c, 'manager');
  await lockOrg(c.o, 'street');
  const org = await getOrg(c), st = await loadSettings(c);
  if (!org.featureEnabled || !st.org.street_pricing_enabled || org.paused) return null;
  const period = isoWeek(localDate(c.now, 'UTC'));
  const { tx, orgId } = c.o;
  if (trigger === 'schedule' && (await tx.select().from(s.streetRecommendation).where(eq(s.streetRecommendation.period, period))).length) return { created: 0, period };
  await tx.update(s.streetRecommendation).set({ status: 'superseded' }).where(inArray(s.streetRecommendation.status, ['pending_approval', 'draft']));
  const fmt = (n: number) => formatMoney(n, org.currency, org.locale);
  let created = 0;
  for (const x of await streetSignals(c)) {
    if (!x.limits) continue; // no limits yet: nothing is suggested
    const set = st.forSite(x.site.id);
    const r = priceStreetRate({ current: x.unitType.streetRate, currency: org.currency, occupied: x.occupied, rentable: x.rentable, before: x.before, avgDaysVacant: x.avgDaysVacant, enquiries: x.enquiries, competitors: x.competitors, min: x.limits.min, max: x.limits.max },
      { maxWeekPct: set.street_max_week_pct, minChangePct: set.street_min_change_pct, priceFormat: set.price_format });
    if (r.kind !== 'change') continue;
    const why = r.reasons.map(k => REASON_TEXT[k]).join('; ');
    const explanation = `${x.unitType.label} at ${x.site.name}: ${r.delta > 0 ? 'raise' : 'lower'} the new-customer price from ${fmt(x.unitType.streetRate!)} to ${fmt(r.proposed)} (${(r.deltaBp / 100).toFixed(1)}%), because ${why}. It is ${Math.floor(r.occupancyBp / 100)}% full.`;
    await tx.insert(s.streetRecommendation).values({
      orgId, period, siteId: x.site.id, unitTypeId: x.unitType.id, currentRate: x.unitType.streetRate!, proposedRate: r.proposed, delta: r.delta, deltaBp: r.deltaBp,
      reasons: r.reasons, explanation, signals: { occupied: x.occupied, rentable: x.rentable, before: x.before, avgDaysVacant: x.avgDaysVacant, enquiries: x.enquiries, competitors: x.competitors, limits: { min: x.limits.min, max: x.limits.max } },
      version: STREET_VERSION, status: st.org.mode === 'shadow' ? 'draft' : 'pending_approval', createdAt: c.now,
    });
    created++;
  }
  await log(c, 'street.plan', 'organization', orgId, undefined, { period, created, trigger });
  return { created, period };
}

const DECIDABLE: StreetStatus[] = ['pending_approval'];
export async function decideStreet(c: Ctx, ids: string[], approve: boolean): Promise<number> {
  await requireRole(c, 'manager');
  if (!ids.length) return 0;
  const rows = await c.o.tx.update(s.streetRecommendation).set({ status: approve ? 'approved' : 'rejected', decidedBy: actorId(c.actor), decidedAt: c.now })
    .where(and(inArray(s.streetRecommendation.id, ids), inArray(s.streetRecommendation.status, DECIDABLE))).returning();
  for (const r of rows) await log(c, approve ? 'street.approved' : 'street.rejected', 'street_rate_recommendation', r.id);
  return rows.length;
}

async function recordApplied(c: Ctx, r: StreetRec): Promise<void> {
  const [t] = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.id, r.unitTypeId));
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, r.siteId));
  await c.o.tx.update(s.unitType).set({ streetRate: r.proposedRate }).where(eq(s.unitType.id, r.unitTypeId));
  await c.o.tx.insert(s.streetRateChange).values({ orgId: c.o.orgId, unitTypeId: r.unitTypeId, oldRate: t?.streetRate ?? r.currentRate, newRate: r.proposedRate, on: localDate(c.now, site!.timeZone), source: 'this_product', recommendationId: r.id });
  await c.o.tx.update(s.streetRecommendation).set({ status: 'applied', appliedAt: c.now, lastError: null }).where(eq(s.streetRecommendation.id, r.id));
  await log(c, 'street.applied', 'street_rate_recommendation', r.id, { rate: r.currentRate }, { rate: r.proposedRate });
}

/**
 * Applies approved changes: through the connector when it can write street rates (outside the transaction,
 * idempotent key), otherwise a manual task. A rate changed in the operator's system since the suggestion is left alone.
 */
export async function applyStreetDue(db: RootDb, orgId: string, connector: StorageConnector, now: Date): Promise<{ applied: number; manual: number; failed: number; stale: number }> {
  const out = { applied: 0, manual: 0, failed: 0, stale: 0 };
  const sys = { kind: 'system' as const };
  const due = await withOrg(db, orgId, o => o.tx.select({ r: s.streetRecommendation, t: s.unitType, site: s.site }).from(s.streetRecommendation)
    .innerJoin(s.unitType, eq(s.unitType.id, s.streetRecommendation.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.streetRecommendation.siteId))
    .where(eq(s.streetRecommendation.status, 'approved')));
  for (const { r, t, site } of due) {
    if (t.streetRate !== r.currentRate) {
      await withOrg(db, orgId, o => o.tx.update(s.streetRecommendation).set({ status: 'superseded', lastError: 'RATE_CHANGED' }).where(eq(s.streetRecommendation.id, r.id)));
      out.stale++; continue;
    }
    if (!connector.capabilities().canWriteStreetRate || !connector.writeStreetRate) {
      await withOrg(db, orgId, async o => {
        await o.tx.update(s.streetRecommendation).set({ status: 'awaiting_manual_apply' }).where(eq(s.streetRecommendation.id, r.id));
        await openTask({ o, actor: sys, now }, { kind: 'street_rate', dedupeKey: `street:${r.id}`, detail: { streetRecommendationId: r.id, unitType: t.label, site: site.name, from: r.currentRate, to: r.proposedRate } });
      });
      out.manual++; continue;
    }
    try {
      await connector.writeStreetRate({ siteId: site.externalId, unitType: t.label, newRate: r.proposedRate, idempotencyKey: `street:${r.id}` });
      await withOrg(db, orgId, o => recordApplied({ o, actor: sys, now }, r));
      out.applied++;
    } catch (e) {
      const attempts = r.applyAttempts + 1;
      await withOrg(db, orgId, o => o.tx.update(s.streetRecommendation).set({ applyAttempts: attempts, lastError: e instanceof Error ? e.name : 'Error', status: attempts >= 5 ? 'apply_failed' : 'approved' }).where(eq(s.streetRecommendation.id, r.id)));
      out.failed++;
    }
  }
  return out;
}
/** The owner changed the rate in their own system: record it. */
export async function confirmStreetApplied(c: Ctx, id: string): Promise<void> {
  await requireRole(c, 'manager');
  const [r] = await c.o.tx.select().from(s.streetRecommendation).where(eq(s.streetRecommendation.id, id));
  if (!r || r.status !== 'awaiting_manual_apply') throw new WorkflowError('NOT_FOUND', 'Nothing to confirm');
  await recordApplied(c, r);
  await c.o.tx.update(s.manualTask).set({ status: 'done', doneBy: actorId(c.actor), doneAt: c.now }).where(eq(s.manualTask.dedupeKey, `street:${id}`));
}

export interface StreetComparison { recommendationId: string; label: string; site: string; change: number; changeBp: number; on: string; thisDeltaPts: number; othersDeltaPts: number | null; matched: number }
/**
 * Before/after, labelled as a comparison and not proof of cause (D40): occupancy change over the 28 days after
 * a street-rate change, against the median change of unit types at the same organization that didn't change then.
 */
export async function streetComparison(c: Ctx): Promise<StreetComparison[]> {
  await requireRole(c, 'viewer');
  const { tx } = c.o;
  const applied = await tx.select({ ch: s.streetRateChange, t: s.unitType, site: s.site }).from(s.streetRateChange)
    .innerJoin(s.unitType, eq(s.unitType.id, s.streetRateChange.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.unitType.siteId))
    .where(eq(s.streetRateChange.source, 'this_product'));
  const changes = await tx.select().from(s.streetRateChange);
  const snaps = await tx.select().from(s.occupancySnapshot);
  const at = (typeId: string, day: string) => snaps.filter(x => x.unitTypeId === typeId && x.day <= day).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
  // The end reading is the first snapshot in the week after day 28 (data often arrives a few days late), else the last before it.
  const after = (typeId: string, day: string) => snaps.filter(x => x.unitTypeId === typeId && x.day >= day && x.day <= addDays(day, 7)).sort((a, b) => (a.day < b.day ? -1 : 1))[0] ?? at(typeId, day);
  const pts = (typeId: string, from: string, to: string) => {
    const a = at(typeId, from), b = after(typeId, to);
    return a && b && a.rentable && b.rentable && a.day !== b.day ? ((b.occupied / b.rentable) - (a.occupied / a.rentable)) * 100 : null;
  };
  const types = await tx.select().from(s.unitType);
  const out: StreetComparison[] = [];
  for (const { ch, t, site } of applied) {
    const end = addDays(ch.on, 28);
    if (end > localDate(c.now, site.timeZone)) continue; // not 28 days yet
    const mine = pts(t.id, ch.on, end);
    if (mine === null) continue;
    const others = types.filter(o => o.id !== t.id && !changes.some(x => x.unitTypeId === o.id && x.on >= addDays(ch.on, -28) && x.on <= end))
      .map(o => pts(o.id, ch.on, end)).filter((v): v is number => v !== null).sort((a, b) => a - b);
    const median = others.length ? (others.length % 2 ? others[(others.length - 1) / 2]! : (others[others.length / 2 - 1]! + others[others.length / 2]!) / 2) : null;
    out.push({ recommendationId: ch.recommendationId ?? '', label: t.label, site: site.name, change: ch.newRate - (ch.oldRate ?? ch.newRate), changeBp: ch.oldRate ? Math.trunc(((ch.newRate - ch.oldRate) * 10_000) / ch.oldRate) : 0, on: ch.on,
      thisDeltaPts: Math.round(mine * 10) / 10, othersDeltaPts: median === null ? null : Math.round(median * 10) / 10, matched: others.length });
  }
  return out;
}
export const expireStreet = async (c: Ctx) => c.o.tx.update(s.streetRecommendation).set({ status: 'expired' })
  .where(and(eq(s.streetRecommendation.status, 'pending_approval'), lte(s.streetRecommendation.createdAt, new Date(c.now.getTime() - (await loadSettings(c)).org.approval_expiry_days * 86_400_000)))).returning().then(r => r.length);
