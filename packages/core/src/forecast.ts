import { createRng } from './rng.ts';
import { priceLease, type LeaseInput, type Proposal, type RiskBand, type Skip } from './pricing-engine.ts';
import type { Settings } from './settings.ts';
import type { IsoDate } from './dates.ts';

export const FORECAST_VERSION = 'forecast-1.0.0';
/** Placeholder assumptions (PLAN.md D15): chance a tenant leaves within 90 days BECAUSE of the increase. */
export interface MoveOutTable { upToBp: (number | null)[]; p: Record<RiskBand, number[]>; version: string; calibrated: boolean }
export const DEFAULT_MOVE_OUT: MoveOutTable = {
  upToBp: [500, 1000, 1500, null], version: 'default-1', calibrated: false,
  p: { low: [0.01, 0.03, 0.05, 0.08], medium: [0.02, 0.05, 0.08, 0.12], high: [0.04, 0.08, 0.13, 0.18] },
};
export const DEFAULT_VACANCY_MONTHS = 2;

/** Compares exact amounts so an increase just over a boundary is not floored into the lower bucket. */
export function moveOutProbability(p: Pick<Proposal, 'riskBand' | 'delta' | 'currentRent'>, t: MoveOutTable): number {
  const i = t.upToBp.findIndex(b => b === null || p.delta * 10_000 <= b * p.currentRent);
  return t.p[p.riskBand][i]!;
}
export function expectedNet12m(a: { delta: number; currentRent: number; p: number; vacancyMonths: number }): number {
  return Math.round((1 - a.p) * a.delta * 12 - a.p * a.currentRent * a.vacancyMonths);
}
export interface Range { p10: number; expected: number; p90: number }
export interface BatchForecast {
  version: string; tableVersion: string; calibrated: boolean; count: number; grossMonthly: number;
  extraMonthly: Range; moveOuts: Range; net12m: Range;
}
/** seasonalFactor: the move-out factor of the month the increase takes effect (1 = average month; omitted = 1). */
export interface ForecastItem { delta: number; currentRent: number; riskBand: RiskBand; vacancyMonths?: number; seasonalFactor?: number }

export function forecastBatch(items: readonly ForecastItem[], seed: string, table = DEFAULT_MOVE_OUT, draws = 2000): BatchForecast {
  const rows = items.map(i => ({ ...i, p: Math.min(1, moveOutProbability(i, table) * (i.seasonalFactor ?? 1)), vac: i.vacancyMonths ?? DEFAULT_VACANCY_MONTHS }));
  const rng = createRng(`${FORECAST_VERSION}:${seed}`);
  const m: number[] = [], o: number[] = [], n: number[] = [];
  for (let k = 0; k < draws; k++) {
    let extra = 0, outs = 0, net = 0;
    for (const r of rows) {
      if (rng() < r.p) { outs++; net -= Math.round(r.currentRent * r.vac); } else { extra += r.delta; net += r.delta * 12; }
    }
    m.push(extra); o.push(outs); n.push(net);
  }
  const range = (xs: number[], expected: number): Range => {
    xs.sort((a, b) => a - b);
    return { p10: xs[Math.floor(0.1 * (draws - 1))]!, expected, p90: xs[Math.ceil(0.9 * (draws - 1))]! };
  };
  const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((a, r) => a + f(r), 0);
  return {
    version: FORECAST_VERSION, tableVersion: table.version, calibrated: table.calibrated, count: rows.length, grossMonthly: sum(r => r.delta),
    extraMonthly: range(m, Math.round(sum(r => (1 - r.p) * r.delta))),
    moveOuts: range(o, sum(r => r.p)),
    net12m: range(n, sum(r => expectedNet12m({ ...r, vacancyMonths: r.vac }))),
  };
}

export interface WhatIfResult { proposals: Proposal[]; skips: Skip[]; forecast: BatchForecast }
/** Pure: no storage access, inputs are not mutated. */
export function whatIf(leases: readonly LeaseInput[], settings: Settings, today: IsoDate, seed: string, table = DEFAULT_MOVE_OUT): WhatIfResult {
  const proposals: Proposal[] = [], skips: Skip[] = [];
  for (const l of leases) {
    const r = priceLease(l, settings, today);
    if (r.kind === 'proposal') proposals.push(r); else skips.push(r);
  }
  return { proposals, skips, forecast: forecastBatch(proposals, seed, table) };
}
