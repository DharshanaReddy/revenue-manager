import { createHash, randomUUID } from 'node:crypto';
import { and, desc, eq, gt, inArray, lt } from 'drizzle-orm';
import {
  addDays, assignHoldout, DEFAULT_MOVE_OUT, ENGINE_VERSION, expectedNet12m, DEFAULT_VACANCY_MONTHS, FORECAST_VERSION, forecastBatch, formatMoney, HOLDOUT_WINDOW_DAYS,
  isoWeek, localDate, MONTH_NAMES, moveOutProbability, priceLease, whatIf, type LeaseInput, type MoveOutTable, type Proposal, type Settings, type Skip, type WhatIfResult,
} from '@stowly/core';
import { ev, lockOrg, s, type RecStatus } from '@stowly/db';
import { getOrg, log, requireRole, transition, WorkflowError, type Ctx, type Rec } from './base.ts';
import { loadSettings } from './setup.ts';
import { factorFor, seasonalDate, siteSeasons } from './seasons.ts';
import { approve } from './approvals.ts';

const LIVE: RecStatus[] = ['approved', 'edited', 'held', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'apply_failed'];

export interface LoadedLease { input: LeaseInput; siteToday: string; settings: Settings; timeZone: string }
/** Builds engine inputs. Occupancy = occupied / (all units of the type at the site minus out-of-service). */
export async function loadLeases(c: Ctx, opts: { ignoreRecId?: string; leaseId?: string } = {}): Promise<LoadedLease[]> {
  const { tx } = c.o;
  const org = await getOrg(c), settings = await loadSettings(c);
  const sites = new Map((await tx.select().from(s.site)).map(x => [x.id, x]));
  const units = await tx.select().from(s.unit);
  const types = new Map((await tx.select().from(s.unitType)).map(t => [t.id, t]));
  const occ = new Map<string, { o: number; r: number }>();
  for (const u of units) {
    if (u.status === 'out_of_service') continue;
    const x = occ.get(u.unitTypeId) ?? { o: 0, r: 0 };
    x.r++; if (u.status === 'occupied') x.o++;
    occ.set(u.unitTypeId, x);
  }
  const unitById = new Map(units.map(u => [u.id, u]));
  const hist = new Map<string, string[]>();
  for (const h of await tx.select().from(s.rateHistory)) if (h.oldRent === null || h.newRent > h.oldRent) hist.set(h.leaseId, [...(hist.get(h.leaseId) ?? []), h.effectiveDate]);
  const pending = new Set((await tx.select().from(s.recommendation).where(inArray(s.recommendation.status, LIVE))).filter(r => r.id !== opts.ignoreRecId).map(r => r.leaseId));
  const controls = (await tx.select().from(s.holdoutAssignment).where(eq(s.holdoutAssignment.group, 'control')));
  // Outside signals (D33), live for 90 days: arrears exclude; move-out requests and complaints mean high risk.
  const signals = await tx.select().from(ev.tenantSignal).where(gt(ev.tenantSignal.until, c.now));
  const signalOf = (tenantId: string, kind: string) => signals.some(x => x.tenantId === tenantId && x.kind === kind);
  const leases = opts.leaseId ? await tx.select().from(s.lease).where(eq(s.lease.id, opts.leaseId)) : await tx.select().from(s.lease);
  return leases.sort((a, b) => (a.id < b.id ? -1 : 1)).map(l => {
    const site = sites.get(l.siteId)!, unit = unitById.get(l.unitId)!, type = types.get(unit.unitTypeId)!;
    const siteToday = localDate(c.now, site.timeZone), st = settings.forSite(l.siteId), o = occ.get(unit.unitTypeId) ?? { o: 0, r: 0 };
    return {
      siteToday, settings: st, timeZone: site.timeZone,
      input: {
        leaseId: l.id, tenantId: l.tenantId, unitId: l.unitId, unitLabel: unit.label, siteId: l.siteId, unitTypeId: unit.unitTypeId, active: l.status === 'active',
        currency: org.currency, currentRent: l.currentRent, streetRate: type.streetRate, streetCurrency: org.currency, moveInDate: l.moveInDate, billingDay: l.billingDay,
        delinquent: signalOf(l.tenantId, 'delinquent') ? true : l.delinquent, riskFlag: signalOf(l.tenantId, 'move_out_requested') || signalOf(l.tenantId, 'complaint_logged'), latePaymentLast6m: l.latePaymentLast6m, promoEndDate: l.promoEndDate, onPromo: l.onPromo,
        increaseDates: (hist.get(l.id) ?? []).sort(), increasePending: pending.has(l.id),
        held: controls.some(h => h.tenantId === l.tenantId && h.startsOn <= siteToday && h.endsOn >= siteToday),
        occupied: o.o, rentable: o.r, siteDataStale: !site.dataAsOf || c.now.getTime() - site.dataAsOf.getTime() > st.stale_after_days * 86_400_000,
      },
    };
  });
}
export async function currentMoveOutTable(c: Ctx): Promise<MoveOutTable> {
  const [v] = await c.o.tx.select().from(s.calibrationVersion).orderBy(desc(s.calibrationVersion.createdAt)).limit(1);
  return v?.table ?? DEFAULT_MOVE_OUT;
}

/** Deterministic explanation. Contains no tenant details. The LLM version must validate against the same numbers. */
export function explain(p: Proposal, l: LeaseInput, st: Settings, locale: string): string {
  const f = (n: number) => formatMoney(n, l.currency, locale);
  const pct = (p.deltaBp / 100).toFixed(1), occ = Math.floor((l.occupied * 100) / l.rentable);
  const cap = p.reasonCodes.includes('CAPPED_BY_MAX_PCT') ? `, capped by your ${st.max_increase_pct}% limit`
    : p.reasonCodes.includes('CAPPED_BY_MAX_AMOUNT') ? `, capped by your ${f(st.max_increase_amount!)} limit`
      : p.reasonCodes.includes('CAPPED_BY_STREET_RATE') ? ', capped by your current price for new customers' : '';
  const risk = p.reasonCodes.includes('REDUCED_FOR_RISK') ? ' Reduced because this tenant is more likely to leave.' : '';
  const late = p.paymentHistoryUnknown ? ' Payment history is unknown.' : '';
  return `${l.unitLabel} pays ${f(p.currentRent)}/month; new customers pay ${f(p.streetRate)} and this size is ${occ}% full. Suggest +${f(p.delta)} (${pct}%)${cap}.${risk}${late}`;
}

/** Read-only: writes nothing. */
export async function runWhatIf(c: Ctx, patch: Partial<Pick<Settings, 'goal' | 'max_increase_pct' | 'gap_capture_pct' | 'occupancy_floor_pct' | 'risk_bands_allowed'>>, seed = 'what-if'): Promise<WhatIfResult> {
  await requireRole(c, 'viewer');
  const table = await currentMoveOutTable(c), proposals: Proposal[] = [], skips: Skip[] = [];
  const groups = new Map<string, LoadedLease[]>();
  for (const l of await loadLeases(c)) groups.set(l.input.siteId, [...(groups.get(l.input.siteId) ?? []), l]);
  for (const ls of groups.values()) {
    const r = whatIf(ls.map(x => x.input), { ...ls[0]!.settings, ...patch }, ls[0]!.siteToday, seed, table);
    proposals.push(...r.proposals); skips.push(...r.skips);
  }
  return { proposals, skips, forecast: forecastBatch(proposals, seed, table) };
}

export async function startRun(c: Ctx, trigger: 'schedule' | 'manual', opts: { seed?: string } = {}): Promise<{ runId: string; created: boolean }> {
  await requireRole(c, 'manager');
  await lockOrg(c.o, 'run');
  const { tx, orgId } = c.o;
  const org = await getOrg(c), settings = await loadSettings(c);
  if (!org.featureEnabled || !settings.org.enabled) throw new WorkflowError('NOT_READY', 'The Revenue Manager is switched off');
  if (org.paused) throw new WorkflowError('PAUSED', 'The Revenue Manager is paused');
  const period = isoWeek(localDate(c.now, 'UTC'));
  const same = await tx.select().from(s.run).where(eq(s.run.period, period)).orderBy(desc(s.run.sequence));
  if (trigger === 'schedule' && same.length) return { runId: same[0]!.id, created: false };

  const loaded = await loadLeases(c), table = await currentMoveOutTable(c);
  const seed = opts.seed ?? randomUUID(), runId = randomUUID(), mode = settings.org.mode;
  const byLease = new Map(loaded.map(l => [l.input.leaseId, l]));
  const skips: Skip[] = []; let proposals: Proposal[] = [];
  for (const l of loaded) { const r = priceLease(l.input, l.settings, l.siteToday); if (r.kind === 'proposal') proposals.push(r); else skips.push(r); }

  // Seasonal timing (D37), before the holdout so a deferred tenant is not assigned to either group.
  // The date assumes a notice tomorrow; it is worked out again, the same way, when the notice really goes.
  const seasons = await siteSeasons(c), factor = new Map<string, number>(), shiftedFrom = new Map<string, number>();
  proposals = proposals.filter(p => {
    const l = byLease.get(p.leaseId)!, ss = seasons.get(l.input.siteId)!;
    const a = seasonalDate(ss, l, addDays(l.siteToday, 1));
    if (!a) return true;
    if (a.kind === 'defer') { skips.push({ kind: 'skip', leaseId: p.leaseId, reason: 'SEASONAL_DEFER', detail: `${ss.name}|${a.month}` }); return false; }
    if (a.kind === 'shift') { p.reasonCodes.push('SEASONAL_SHIFT'); shiftedFrom.set(p.leaseId, Number(a.from.slice(5, 7))); }
    factor.set(p.leaseId, factorFor(ss, a.date));
    return true;
  });

  // Superseded first so the one-live-increase index cannot collide.
  const old = await tx.select().from(s.recommendation).where(inArray(s.recommendation.status, ['pending_approval', 'draft']));
  for (const r of old) await transition(c, r, 'invalidated', { statusReason: 'REPLACED_BY_NEW_PLAN' });
  await tx.update(s.run).set({ status: 'superseded' }).where(eq(s.run.status, 'completed'));

  const assignments: (typeof s.holdoutAssignment.$inferInsert)[] = [];
  if (mode !== 'shadow') {
    const prior = await tx.select().from(s.holdoutAssignment).orderBy(desc(s.holdoutAssignment.startsOn));
    const latest = new Map<string, (typeof prior)[number]>();
    for (const a of prior) if (!latest.has(a.tenantId)) latest.set(a.tenantId, a);
    const byTenant = new Map<string, Proposal[]>();
    for (const p of proposals) { const t = byLease.get(p.leaseId)!.input.tenantId; byTenant.set(t, [...(byTenant.get(t) ?? []), p]); }
    const cands = [...byTenant].filter(([t, ps]) => { const a = latest.get(t); return !a || a.endsOn < byLease.get(ps[0]!.leaseId)!.siteToday; }).map(([tenantId, ps]) => {
      const top = byLease.get([...ps].sort((a, b) => b.currentRent - a.currentRent || (a.leaseId < b.leaseId ? -1 : 1))[0]!.leaseId)!.input;
      return { tenantId, stratum: `${top.siteId}|${top.unitTypeId}`, wasControlLastWindow: latest.get(tenantId)?.group === 'control' };
    });
    const controls = new Set<string>();
    for (const a of assignHoldout(cands, settings.org.holdout_pct, seed)) {
      if (a.group === 'control') controls.add(a.tenantId);
      for (const p of byTenant.get(a.tenantId)!) {
        const startsOn = byLease.get(p.leaseId)!.siteToday;
        assignments.push({ orgId, runId, leaseId: p.leaseId, tenantId: a.tenantId, group: a.group, stratum: a.stratum, randomized: a.randomized, riskBand: p.riskBand, baselineRent: p.currentRent, tableProb: moveOutProbability(p, table), startsOn, endsOn: addDays(startsOn, HOLDOUT_WINDOW_DAYS) });
      }
    }
    for (const p of proposals) if (controls.has(byLease.get(p.leaseId)!.input.tenantId)) skips.push({ kind: 'skip', leaseId: p.leaseId, reason: 'HELD_FOR_MEASUREMENT' });
    proposals = proposals.filter(p => !controls.has(byLease.get(p.leaseId)!.input.tenantId));
  }

  const counts: Record<string, number> = { leases: loaded.length, proposals: proposals.length, controls: assignments.filter(a => a.group === 'control').length };
  for (const k of skips) counts[`skip:${k.reason}`] = (counts[`skip:${k.reason}`] ?? 0) + 1;
  const snapshot = Object.fromEntries(new Map(loaded.map(l => [l.input.siteId, l.settings])));
  await tx.insert(s.run).values({
    id: runId, orgId, period, sequence: (same[0]?.sequence ?? 0) + 1, trigger, status: 'completed', mode, engineVersion: ENGINE_VERSION, forecastVersion: FORECAST_VERSION, seed,
    inputHash: createHash('sha256').update(JSON.stringify(loaded.map(l => [l.input, l.siteToday]))).digest('hex'), settingsSnapshot: { org: settings.org, sites: snapshot }, moveOutTable: table, counts,
    forecast: forecastBatch(proposals.map(p => ({ ...p, seasonalFactor: factor.get(p.leaseId) ?? 1 })), seed, table), expiresAt: new Date(c.now.getTime() + settings.org.approval_expiry_days * 86_400_000), createdAt: c.now,
  });
  const recs: Rec[] = [];
  for (const p of proposals) {
    const l = byLease.get(p.leaseId)!, prob = Math.min(1, moveOutProbability(p, table) * (factor.get(p.leaseId) ?? 1)), from = shiftedFrom.get(p.leaseId);
    const [r] = await tx.insert(s.recommendation).values({
      orgId, runId, leaseId: p.leaseId, unitId: l.input.unitId, siteId: l.input.siteId, tenantId: l.input.tenantId, currentRent: p.currentRent, streetRateAtCalc: p.streetRate, proposedRent: p.proposedRent, delta: p.delta, deltaBp: p.deltaBp,
      reasonCodes: p.reasonCodes, explanation: explain(p, l.input, l.settings, org.locale) + (from ? ` Starts after ${MONTH_NAMES[from - 1]}, when move-outs here usually rise.` : ''), riskScore: p.riskScore, riskBand: p.riskBand, paymentHistoryUnknown: p.paymentHistoryUnknown,
      expectedMoveOutProb: prob, expectedNet12m: expectedNet12m({ delta: p.delta, currentRent: p.currentRent, p: prob, vacancyMonths: DEFAULT_VACANCY_MONTHS }),
      engineVersion: ENGINE_VERSION, forecastVersion: FORECAST_VERSION, status: mode === 'shadow' ? 'draft' : 'pending_approval',
    }).returning();
    recs.push(r!);
  }
  if (skips.length) await tx.insert(s.leaseSkip).values(skips.map(k => ({ orgId, runId, leaseId: k.leaseId, reason: k.reason, detail: k.detail })));
  if (assignments.length) await tx.insert(s.holdoutAssignment).values(assignments);
  await log(c, 'run.completed', 'run', runId, undefined, { mode, trigger, counts });
  if (mode === 'auto_within_guardrails') {
    const ids = recs.filter(r => r.riskBand !== 'high').map(r => r.id);
    if (ids.length) await approve({ ...c, actor: { kind: 'system' } }, ids);
  }
  return { runId, created: true };
}

export async function expireOld(c: Ctx): Promise<number> {
  const rows = await c.o.tx.select({ rec: s.recommendation }).from(s.recommendation).innerJoin(s.run, eq(s.run.id, s.recommendation.runId))
    .where(and(eq(s.recommendation.status, 'pending_approval'), lt(s.run.expiresAt, c.now)));
  for (const { rec } of rows) await transition(c, rec, 'expired');
  return rows.length;
}
