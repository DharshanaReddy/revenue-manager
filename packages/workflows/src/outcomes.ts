import { randomUUID } from 'node:crypto';
import { addDays, analyzeHoldout, calibrate, localDate, type Analysis, type BandCounts, type RiskBand, type TenantOutcome } from '@stowly/core';
import { s } from '@stowly/db';
import { log, type Ctx } from './base.ts';
import { currentMoveOutTable } from './runs.ts';

export const CHECKPOINTS = [30, 60, 90, 180] as const;

/** Billed base rent over `days`, as 30-day months. Uses the rent in force each day and stops at move-out. */
export function billedRent(a: { baseline: number; start: string; days: number; changes: { on: string; rent: number }[]; movedOut: string | null }): number {
  let total = 0;
  const changes = [...a.changes].sort((x, y) => (x.on < y.on ? -1 : 1));
  for (let i = 0; i < a.days; i++) {
    const d = addDays(a.start, i);
    if (a.movedOut && d >= a.movedOut) break;
    let rent = a.baseline;
    for (const ch of changes) if (ch.on > a.start && ch.on <= d) rent = ch.rent;
    total += rent;
  }
  return Math.round(total / 30);
}

/** Records each checkpoint once. Unknown leases and sites whose data predates the checkpoint wait, so a missing row is never read as a move-out. */
export async function recordOutcomes(c: Ctx): Promise<number> {
  const { tx, orgId } = c.o;
  const leases = new Map((await tx.select().from(s.lease)).map(l => [l.id, l]));
  const sites = new Map((await tx.select().from(s.site)).map(x => [x.id, x]));
  const hist = await tx.select().from(s.rateHistory);
  const done = new Set((await tx.select().from(s.outcome)).map(o => `${o.runId}:${o.leaseId}:${o.checkpoint}`));
  let n = 0;
  for (const a of await tx.select().from(s.holdoutAssignment)) {
    const lease = leases.get(a.leaseId)!, site = sites.get(lease.siteId)!;
    if (lease.status === 'missing_from_import' || !site.dataAsOf) continue;
    for (const cp of CHECKPOINTS) {
      const end = addDays(a.startsOn, cp);
      if (done.has(`${a.runId}:${a.leaseId}:${cp}`) || localDate(site.dataAsOf, site.timeZone) < end) continue;
      const out = lease.status === 'ended' && lease.moveOutDate && lease.moveOutDate < end ? lease.moveOutDate : null;
      const changes = hist.filter(h => h.leaseId === a.leaseId).map(h => ({ on: h.effectiveDate, rent: h.newRent }));
      await tx.insert(s.outcome).values({ orgId, runId: a.runId, leaseId: a.leaseId, group: a.group, checkpoint: cp, stillTenant: !out, movedOutDate: out, rentBilled: billedRent({ baseline: a.baselineRent, start: a.startsOn, days: cp, changes, movedOut: out }), recordedAt: c.now }).onConflictDoNothing();
      n++;
    }
  }
  return n;
}

async function rows(c: Ctx, checkpoint: 90 | 180) {
  const out = new Map((await c.o.tx.select().from(s.outcome)).filter(o => o.checkpoint === checkpoint).map(o => [`${o.runId}:${o.leaseId}`, o]));
  return (await c.o.tx.select().from(s.holdoutAssignment)).flatMap(a => { const o = out.get(`${a.runId}:${a.leaseId}`); return o ? [{ a, o }] : []; });
}
export async function analyze(c: Ctx, checkpoint: 90 | 180): Promise<Analysis> {
  const raised = new Set((await c.o.tx.select().from(s.recommendation)).filter(r => r.status === 'applied').map(r => `${r.runId}:${r.tenantId}`));
  const byTenant = new Map<string, TenantOutcome>();
  for (const { a, o } of await rows(c, checkpoint)) {
    const k = `${a.runId}:${a.tenantId}`;
    const t = byTenant.get(k) ?? { tenantId: a.tenantId, group: a.group, randomized: a.randomized, leases: 0, baselineMonthly: 0, billed: 0, months: checkpoint / 30, leasesMovedOut: 0, actuallyRaised: raised.has(k) };
    t.leases++; t.baselineMonthly += a.baselineRent; t.billed += o.rentBilled; if (!o.stillTenant) t.leasesMovedOut++;
    byTenant.set(k, t);
  }
  return analyzeHoldout([...byTenant.values()], `${c.o.orgId}:${checkpoint}`);
}
/** This organization's outcomes only; nothing is pooled. */
export async function calibrateOrg(c: Ctx): Promise<boolean> {
  const table = await currentMoveOutTable(c);
  if (table.calibrated) return false; // recalibration needs outcomes not already used; decided later
  const counts: Partial<Record<RiskBand, BandCounts & { sum: number }>> = {};
  for (const { a, o } of await rows(c, 90)) {
    if (!a.randomized) continue;
    const b = (counts[a.riskBand] ??= { treated: 0, treatedOut: 0, control: 0, controlOut: 0, priorMean: 0, sum: 0 });
    if (a.group === 'treatment') { b.treated++; b.sum += a.tableProb; if (!o.stillTenant) b.treatedOut++; } else { b.control++; if (!o.stillTenant) b.controlOut++; }
  }
  for (const b of Object.values(counts)) b.priorMean = b.treated ? b.sum / b.treated : 0;
  const next = calibrate(table, counts, `cal-${randomUUID()}`);
  if (next === table) return false;
  await c.o.tx.insert(s.calibrationVersion).values({ orgId: c.o.orgId, table: next, createdAt: c.now });
  await log(c, 'forecast.calibrated', 'calibration', next.version, table, next);
  return true;
}
