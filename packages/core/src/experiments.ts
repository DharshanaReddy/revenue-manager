import { createRng, shuffle } from './rng.ts';
import type { RiskBand } from './pricing-engine.ts';
import type { MoveOutTable } from './forecast.ts';

export const EXPERIMENT_VERSION = 'experiment-1.0.0';
export const HOLDOUT_WINDOW_DAYS = 180;
export type Group = 'treatment' | 'control';
export interface Candidate { tenantId: string; stratum: string; wasControlLastWindow: boolean }
export interface Assignment {
  tenantId: string; stratum: string; group: Group;
  /** false = forced by rotation, so excluded from analysis */
  randomized: boolean;
}

/** Stratified systematic sampling: each stratum and the total land within one of the target share. */
export function assignHoldout(cands: readonly Candidate[], holdoutPct: number, seed: string): Assignment[] {
  const rng = createRng(`${EXPERIMENT_VERSION}:${seed}`);
  const strata = new Map<string, Candidate[]>();
  for (const c of cands.filter(c => !c.wasControlLastWindow).sort((a, b) => (a.tenantId < b.tenantId ? -1 : 1)))
    strata.set(c.stratum, [...(strata.get(c.stratum) ?? []), c]);
  const ordered = shuffle([...strata.keys()].sort(), rng).flatMap(k => shuffle(strata.get(k)!, rng));
  const f = holdoutPct / 100, u = rng();
  const step = (i: number) => Math.floor(i * f + u);
  return [
    ...ordered.map((c, i): Assignment => ({ tenantId: c.tenantId, stratum: c.stratum, randomized: true, group: step(i + 1) > step(i) ? 'control' : 'treatment' })),
    ...cands.filter(c => c.wasControlLastWindow).map((c): Assignment => ({ tenantId: c.tenantId, stratum: c.stratum, randomized: false, group: 'treatment' })),
  ];
}

export interface TenantOutcome {
  tenantId: string; group: Group; randomized: boolean; leases: number;
  baselineMonthly: number;
  /** billed base rent over the window; zero after a move-out */
  billed: number;
  months: number; leasesMovedOut: number; actuallyRaised: boolean;
}
export interface Analysis {
  status: 'not_enough_data' | 'inconclusive' | 'conclusive'; version: string; treated: number; control: number; actuallyRaised: number;
  liftPerLeaseMonth?: number; ci90?: [number, number]; totalLiftMonthly?: number; totalCi90?: [number, number];
  moveOutRate?: { treatment: number; control: number; diff: number; ci90: [number, number] };
}
export const MIN_CONTROL = 30, MIN_TREATED = 100;

/**
 * Intention-to-treat: tenants stay in their assigned group whatever was later approved.
 * The metric is (billed - baseline x months) per lease-month; the bootstrap resamples whole tenants.
 * Conservative: rent from re-letting a vacated unit is not credited.
 */
export function analyzeHoldout(rows: readonly TenantOutcome[], seed: string, draws = 2000): Analysis {
  const r = rows.filter(x => x.randomized);
  const T = r.filter(x => x.group === 'treatment'), K = r.filter(x => x.group === 'control');
  const base = { version: EXPERIMENT_VERSION, treated: T.length, control: K.length, actuallyRaised: T.filter(x => x.actuallyRaised).length };
  if (T.length < MIN_TREATED || K.length < MIN_CONTROL) return { status: 'not_enough_data', ...base };
  const stats = (xs: readonly TenantOutcome[]) => {
    let v = 0, lm = 0, out = 0, l = 0;
    for (const x of xs) { v += x.billed - x.baselineMonthly * x.months; lm += x.leases * x.months; out += x.leasesMovedOut; l += x.leases; }
    return { v: v / lm, o: out / l, l };
  };
  const t = stats(T), c = stats(K);
  const rng = createRng(`${EXPERIMENT_VERSION}:boot:${seed}`);
  const resample = (xs: readonly TenantOutcome[]) => xs.map(() => xs[Math.floor(rng() * xs.length)]!);
  const lifts: number[] = [], outs: number[] = [];
  for (let i = 0; i < draws; i++) { const a = stats(resample(T)), b = stats(resample(K)); lifts.push(a.v - b.v); outs.push(a.o - b.o); }
  const ci = (xs: number[]): [number, number] => { xs.sort((a, b) => a - b); return [xs[Math.floor(0.05 * (draws - 1))]!, xs[Math.ceil(0.95 * (draws - 1))]!]; };
  const l = ci(lifts), o = ci(outs), lift = t.v - c.v;
  return {
    status: l[0] <= 0 && l[1] >= 0 ? 'inconclusive' : 'conclusive', ...base,
    liftPerLeaseMonth: Math.round(lift), ci90: [Math.round(l[0]), Math.round(l[1])],
    totalLiftMonthly: Math.round(lift * t.l), totalCi90: [Math.round(l[0] * t.l), Math.round(l[1] * t.l)],
    moveOutRate: { treatment: t.o, control: c.o, diff: t.o - c.o, ci90: o },
  };
}

export interface BandCounts {
  treated: number; treatedOut: number; control: number; controlOut: number;
  /** mean table probability of the treated */
  priorMean: number;
}
/** Shrinks observed treatment-minus-control toward the current table (D17). Returns the same object when no band has enough data. */
export function calibrate(table: MoveOutTable, counts: Partial<Record<RiskBand, BandCounts>>, version: string, priorStrength = 200): MoveOutTable {
  const next: MoveOutTable = { ...table, p: { ...table.p }, version, calibrated: true };
  let changed = false;
  for (const band of ['low', 'medium', 'high'] as const) {
    const c = counts[band];
    if (!c || c.treated < MIN_TREATED || c.control < MIN_CONTROL || c.priorMean <= 0) continue;
    const observed = c.treatedOut / c.treated - c.controlOut / c.control;
    const n = (c.treated * c.control) / (c.treated + c.control);
    const target = Math.min(0.5, Math.max(0, (n * observed + priorStrength * c.priorMean) / (n + priorStrength)));
    next.p[band] = table.p[band].map(p => Math.min(0.5, (p * target) / c.priorMean));
    changed = true;
  }
  return changed ? next : table;
}
