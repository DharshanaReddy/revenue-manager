/**
 * Seasonal timing (PLAN.md D37). Move-out rate per calendar month from the site's own lease history,
 * normalized so the average month is 1.0. Too little history gives a neutral profile, and says so.
 */
import { isIsoDate, nextBillingDate, type IsoDate } from './dates.ts';

export interface SeasonalProfile {
  /** Index 0 = January. 1.0 is an average month. */
  factors: number[];
  /** Months of history with tenants in them. */
  months: number;
  neutral: boolean;
  /** Why it is neutral, if it is. */
  neutralReason: 'short_history' | 'no_move_outs' | null;
}
export const NEUTRAL: SeasonalProfile = { factors: Array(12).fill(1), months: 0, neutral: true, neutralReason: 'short_history' };
export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const ym = (s: IsoDate) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;

/**
 * For every whole month up to the one before `asOf`: tenants in place at the start, and how many left
 * during it. Rate per calendar month = all move-outs in that month / all tenant-months at risk.
 */
export function seasonalProfile(leases: readonly { moveIn: IsoDate | null; moveOut: IsoDate | null }[], asOf: IsoDate, minMonths = 24): SeasonalProfile {
  const ok = leases.filter((l): l is { moveIn: IsoDate; moveOut: IsoDate | null } => !!l.moveIn && isIsoDate(l.moveIn) && (l.moveOut === null || isIsoDate(l.moveOut)));
  if (!ok.length) return NEUTRAL;
  const end = ym(asOf); // the current month is incomplete, so it is excluded
  const start = Math.min(...ok.map(l => ym(l.moveIn)));
  const span = end - start;
  if (span <= 0) return NEUTRAL;
  const atRisk = new Array<number>(span).fill(0), outs = new Array<number>(span).fill(0);
  for (const l of ok) {
    // In place at the start of month m if moved in before it and not gone by then.
    const first = ym(l.moveIn) + 1, last = l.moveOut ? Math.min(ym(l.moveOut), end - 1) : end - 1;
    for (let m = Math.max(first, start); m <= last; m++) atRisk[m - start]!++;
    if (l.moveOut) { const k = ym(l.moveOut) - start; if (k >= 0 && k < span && ym(l.moveOut) >= first) outs[k]!++; }
  }
  const months = atRisk.filter(n => n > 0).length;
  if (months < minMonths) return { ...NEUTRAL, months };
  const risk = new Array<number>(12).fill(0), out = new Array<number>(12).fill(0);
  atRisk.forEach((n, i) => { const cal = (start + i) % 12; risk[cal]! += n; out[cal]! += outs[i]!; });
  const rates = risk.map((n, i) => (n ? out[i]! / n : 0));
  const mean = rates.reduce((a, b) => a + b, 0) / 12;
  if (mean === 0) return { ...NEUTRAL, months, neutralReason: 'no_move_outs' };
  return { factors: rates.map(r => Math.round((r / mean) * 1000) / 1000), months, neutral: false, neutralReason: null };
}

/** Months (1-12) to avoid: at or above the threshold, plus any the owner blacked out. */
export function highMonths(p: SeasonalProfile, threshold: number, blackout: readonly number[] = []): Set<number> {
  const out = new Set(blackout.filter(m => Number.isInteger(m) && m >= 1 && m <= 12));
  if (!p.neutral) p.factors.forEach((f, i) => { if (f >= threshold) out.add(i + 1); });
  return out;
}

export type Adjusted = { kind: 'ok'; date: IsoDate } | { kind: 'shift'; date: IsoDate; from: IsoDate } | { kind: 'defer'; month: number };
/**
 * Moves an effective date later only (so the notice period still holds): to the first billing date after
 * the high month(s), if that is within `maxDelayDays`. Otherwise the increase waits for a later plan.
 */
export function seasonalAdjust(date: IsoDate, billingDay: number, align: boolean, high: ReadonlySet<number>, maxDelayDays: number): Adjusted {
  const month = Number(date.slice(5, 7));
  if (!high.has(month)) return { kind: 'ok', date };
  let d = date;
  for (let i = 0; i < 12 && high.has(Number(d.slice(5, 7))); i++) {
    const y = Number(d.slice(0, 4)), m = Number(d.slice(5, 7));
    const firstNext = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
    d = align ? nextBillingDate(firstNext, billingDay) : firstNext;
  }
  if (high.has(Number(d.slice(5, 7)))) return { kind: 'defer', month };
  const delay = (Date.parse(d) - Date.parse(date)) / 86_400_000;
  return delay <= maxDelayDays ? { kind: 'shift', date: d, from: date } : { kind: 'defer', month };
}
