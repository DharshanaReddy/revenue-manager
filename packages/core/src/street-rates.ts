/**
 * Street rates: the price new customers pay, per unit type per site (PLAN.md D39-D40).
 * A documented heuristic, like the rent engine: placeholder weights, not research.
 * Every suggestion stays inside the weekly limit and the owner's minimum and maximum. Integer basis points throughout.
 */
import { exponentOf, roundDownTo, type Currency, type PriceFormat } from './money.ts';

export const STREET_VERSION = 'street-1.0.0';
export const STREET_CONFIG = {
  occupancyBp: [{ atLeast: 9500, bp: 300 }, { atLeast: 9000, bp: 150 }, { atLeast: 8000, bp: 0 }, { atLeast: 7000, bp: -150 }, { atLeast: 0, bp: -300 }],
  trendPointsBp: 200, trendBp: 100,
  longVacancyDays: 60, longVacancyBp: -100, quickLetDays: 14, quickLetBp: 50,
  enquiryUp: 1.25, enquiryDown: 0.75, enquiryMinPrior: 5, enquiryBp: 100,
  /** The default band (D40) around the rate when street-rate pricing was switched on. */
  defaultBandPct: 15,
  /** Competitor prices the owner entered (D46): ignored when older than this, and a nudge when today's price is this far from their median. */
  competitorMaxAgeDays: 60, competitorGapPct: 10, competitorBp: 100,
} as const;

export type StreetReason = 'HIGH_OCCUPANCY' | 'LOW_OCCUPANCY' | 'FILLING_UP' | 'EMPTYING' | 'LONG_VACANCY' | 'QUICK_LETTING' | 'MORE_ENQUIRIES' | 'FEWER_ENQUIRIES' | 'ABOVE_COMPETITORS' | 'BELOW_COMPETITORS' | 'CAPPED_WEEKLY' | 'AT_MIN' | 'AT_MAX';
export type StreetHold = 'NO_RATE' | 'NO_UNITS' | 'NO_SIGNAL' | 'SMALL_CHANGE' | 'AT_LIMIT' | 'BAD_LIMITS';

export interface StreetInput {
  current: number | null; currency: Currency;
  occupied: number; rentable: number;
  /** Occupancy about four weeks ago, from stored snapshots. Null when there is no snapshot that old. */
  before: { occupied: number; rentable: number } | null;
  avgDaysVacant: number | null;
  enquiries: { last30: number; prior30: number } | null;
  /** Fresh competitor prices for this size, entered by the owner. Empty or missing: no competitor signal. */
  competitors?: readonly number[] | null;
  min: number; max: number;
}
export interface StreetSettings { maxWeekPct: number; minChangePct: number; priceFormat: PriceFormat }
export type StreetResult =
  | { kind: 'change'; proposed: number; delta: number; deltaBp: number; reasons: StreetReason[]; occupancyBp: number }
  | { kind: 'hold'; reason: StreetHold; occupancyBp: number | null };

/** Smallest permitted price at or above amount. */
export function roundUpTo(amount: number, format: PriceFormat, currency: Currency): number {
  const down = roundDownTo(amount, format, currency);
  if (down === amount) return amount;
  const unit = 10 ** exponentOf(currency);
  const step = format === 'any' || unit === 1 ? 1 : format === 'half' ? unit / 2 : unit;
  return (down ?? 0) + step;
}

export function priceStreetRate(x: StreetInput, s: StreetSettings): StreetResult {
  if (!x.current || x.current <= 0 || !Number.isSafeInteger(x.current)) return { kind: 'hold', reason: 'NO_RATE', occupancyBp: null };
  if (x.rentable <= 0) return { kind: 'hold', reason: 'NO_UNITS', occupancyBp: null };
  if (!(x.min > 0 && x.min <= x.max)) return { kind: 'hold', reason: 'BAD_LIMITS', occupancyBp: null };
  const c = STREET_CONFIG, reasons: StreetReason[] = [];
  const occ = Math.floor((x.occupied * 10_000) / x.rentable);
  let bp = c.occupancyBp.find(b => occ >= b.atLeast)!.bp;
  if (bp > 0) reasons.push('HIGH_OCCUPANCY'); else if (bp < 0) reasons.push('LOW_OCCUPANCY');
  if (x.before && x.before.rentable > 0) {
    const was = Math.floor((x.before.occupied * 10_000) / x.before.rentable);
    if (occ - was >= c.trendPointsBp) { bp += c.trendBp; reasons.push('FILLING_UP'); }
    else if (was - occ >= c.trendPointsBp) { bp -= c.trendBp; reasons.push('EMPTYING'); }
  }
  if (x.avgDaysVacant !== null) {
    if (x.avgDaysVacant > c.longVacancyDays) { bp += c.longVacancyBp; reasons.push('LONG_VACANCY'); }
    else if (x.avgDaysVacant < c.quickLetDays && occ >= 9000) { bp += c.quickLetBp; reasons.push('QUICK_LETTING'); }
  }
  if (x.enquiries && x.enquiries.prior30 >= c.enquiryMinPrior) {
    const ratio = x.enquiries.last30 / x.enquiries.prior30;
    if (ratio >= c.enquiryUp) { bp += c.enquiryBp; reasons.push('MORE_ENQUIRIES'); }
    else if (ratio <= c.enquiryDown) { bp -= c.enquiryBp; reasons.push('FEWER_ENQUIRIES'); }
  }
  const comp = medianOf(x.competitors ?? []);
  if (comp !== null) {
    const gap = c.competitorGapPct * 100;
    if ((x.current - comp) * 10_000 > gap * comp) { bp -= c.competitorBp; reasons.push('ABOVE_COMPETITORS'); }
    else if ((comp - x.current) * 10_000 > gap * comp) { bp += c.competitorBp; reasons.push('BELOW_COMPETITORS'); }
  }
  if (bp === 0) return { kind: 'hold', reason: 'NO_SIGNAL', occupancyBp: occ };
  const capBp = Math.round(s.maxWeekPct * 100);
  if (Math.abs(bp) > capBp) { bp = Math.sign(bp) * capBp; reasons.push('CAPPED_WEEKLY'); }
  // 1. Aim: the signals' target, rounded towards today. 2. Stay in the owner's band. 3. Move at most this week's pace.
  const raw = x.current + Math.trunc((x.current * bp) / 10_000);
  let target = bp > 0 ? roundDownTo(raw, s.priceFormat, x.currency) ?? x.current : roundUpTo(raw, s.priceFormat, x.currency);
  if (target > x.max) { target = x.max; reasons.push('AT_MAX'); }
  if (target < x.min) { target = x.min; reasons.push('AT_MIN'); }
  const capAmount = Math.floor((x.current * capBp) / 10_000);
  let proposed = target;
  if (target > x.current) proposed = Math.min(target, roundDownTo(x.current + capAmount, s.priceFormat, x.currency) ?? x.current);
  if (target < x.current) proposed = Math.max(target, roundUpTo(Math.max(0, x.current - capAmount), s.priceFormat, x.currency));
  const delta = proposed - x.current;
  // Off-grid rates can round back past today; then there is no move this week.
  if (delta === 0 || Math.sign(delta) !== Math.sign(target - x.current)) return { kind: 'hold', reason: target === x.current && (x.current >= x.max || x.current <= x.min) ? 'AT_LIMIT' : 'SMALL_CHANGE', occupancyBp: occ };
  const deltaBp = Math.trunc((delta * 10_000) / x.current);
  if (Math.abs(deltaBp) < Math.round(s.minChangePct * 100)) return { kind: 'hold', reason: 'SMALL_CHANGE', occupancyBp: occ };
  // Invariants: never beyond the weekly cap or the owner's band.
  if (Math.abs(delta) * 10_000 > capBp * x.current) throw new Error('Street-rate invariant broken: weekly cap');
  if ((delta > 0 && proposed > x.max) || (delta < 0 && proposed < x.min)) throw new Error('Street-rate invariant broken: band');
  return { kind: 'change', proposed, delta, deltaBp, reasons, occupancyBp: occ };
}

/** The default band (D40), from the rate when street-rate pricing was switched on. */
export function defaultBand(rate: number): { min: number; max: number } {
  const p = STREET_CONFIG.defaultBandPct;
  return { min: Math.ceil((rate * (100 - p)) / 100), max: Math.floor((rate * (100 + p)) / 100) };
}

/** Median of whole amounts, rounded down; null when empty. */
export function medianOf(xs: readonly number[]): number | null {
  if (!xs.length) return null;
  const v = [...xs].sort((a, b) => a - b), m = v.length >> 1;
  return v.length % 2 ? v[m]! : Math.floor((v[m - 1]! + v[m]!) / 2);
}

/**
 * D46: a rent increase is never changed by competitor prices, only flagged when the new rent is above the
 * cheapest fresh competitor price the owner entered for that size. Returns that price, or null for no flag.
 */
export function competitorFlag(proposedRent: number, fresh: readonly number[]): number | null {
  if (!fresh.length) return null;
  const low = Math.min(...fresh);
  return proposedRent > low ? low : null;
}
/** Whether a competitor price seen on `seenOn` still counts on `today` (both YYYY-MM-DD). */
export const isFreshCompetitorPrice = (seenOn: string, today: string): boolean =>
  seenOn <= today && (Date.parse(today) - Date.parse(seenOn)) / 86_400_000 <= STREET_CONFIG.competitorMaxAgeDays;
