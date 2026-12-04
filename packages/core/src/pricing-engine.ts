import { addMonths, isIsoDate, monthsElapsed, type IsoDate } from './dates.ts';
import { assertMinor, bpOf, floorNonNegative, gt, min, mul, pctToBp, ratio, roundDownTo, type Currency, type Ratio } from './money.ts';
import type { Settings } from './settings.ts';

export const ENGINE_VERSION = 'engine-1.0.0';
export type RiskBand = 'low' | 'medium' | 'high';
export type ReasonCode =
  | 'BELOW_MARKET' | 'HIGH_OCCUPANCY' | 'LOW_OCCUPANCY' | 'LONG_TENURE'
  | 'CAPPED_BY_MAX_PCT' | 'CAPPED_BY_MAX_AMOUNT' | 'CAPPED_BY_STREET_RATE' | 'REDUCED_FOR_RISK' | 'SEASONAL_SHIFT';
export type SkipReason =
  | 'EXCLUDED' | 'INACTIVE' | 'DELINQUENT' | 'ACTIVE_PROMO' | 'TOO_SOON_SINCE_MOVE_IN' | 'TOO_SOON_SINCE_INCREASE'
  | 'INCREASE_ALREADY_PENDING' | 'MISSING_DATA' | 'OCCUPANCY_BELOW_FLOOR' | 'STALE_DATA' | 'AT_OR_ABOVE_MARKET'
  | 'RISK_BAND_NOT_ALLOWED' | 'BELOW_MIN_INCREASE' | 'HELD_FOR_MEASUREMENT' | 'SEASONAL_DEFER';

/** Heuristic defaults (PLAN.md D14). Documented assumptions, not research. */
export const ENGINE_CONFIG = {
  occupancyBands: [
    { atLeastBp: 9000, modPct: 125 }, { atLeastBp: 8000, modPct: 100 },
    { atLeastBp: 7000, modPct: 75 }, { atLeastBp: 0, modPct: 50 },
  ],
  riskModPct: { low: 100, medium: 75, high: 50 } as Record<RiskBand, number>,
  risk: {
    increaseMaxPoints: 40, increaseFullAtBp: 1500, shortStayPoints: 20, shortStayMonths: 12,
    latePoints: 25, recentIncreasePoints: 15, recentIncreaseMonths: 18, mediumFrom: 30, highFrom: 60,
  },
  longTenureMonths: 24,
};

/** Every input the engine may use. No demographic or protected characteristic exists here, by design. */
export interface LeaseInput {
  leaseId: string; tenantId: string; unitId: string; unitLabel: string; siteId: string; unitTypeId: string;
  active: boolean; currency: Currency;
  currentRent: number | null; streetRate: number | null; streetCurrency: Currency;
  moveInDate: IsoDate | null; billingDay: number | null;
  delinquent: boolean | null; latePaymentLast6m: boolean | null;
  promoEndDate: IsoDate | null; onPromo: boolean;
  increaseDates: IsoDate[]; increasePending: boolean; held: boolean;
  occupied: number; rentable: number; siteDataStale: boolean;
  /**
   * Only the public rent check sets this, for files without vacant units: occupancy is then unknown,
   * so the modifier is a neutral ×1.0 and the occupancy floor is not checked. The product always knows occupancy.
   */
  occupancyUnknown?: boolean;
  /** An outside system reported a move-out request or complaint in the last 90 days: counts as high risk. */
  riskFlag?: boolean;
}
export interface Proposal {
  kind: 'proposal'; leaseId: string; currentRent: number; streetRate: number; proposedRent: number; delta: number; deltaBp: number;
  reasonCodes: ReasonCode[]; riskScore: number; riskBand: RiskBand; paymentHistoryUnknown: boolean;
}
export interface Skip { kind: 'skip'; leaseId: string; reason: SkipReason; detail?: string }
export type EngineResult = Proposal | Skip;
export class InvariantError extends Error { override name = 'InvariantError'; }

export interface Caps { maxPct: number; maxAmount: number | null; street: number; ceiling: number }
export function computeCaps(currentRent: number, streetRate: number, s: Settings): Caps {
  const maxPct = floorNonNegative(bpOf(currentRent, 10_000 + pctToBp(s.max_increase_pct)));
  const maxAmount = s.max_increase_amount === null ? null : currentRent + s.max_increase_amount;
  const street = floorNonNegative(bpOf(streetRate, pctToBp(s.max_rent_vs_street_pct)));
  return { maxPct, maxAmount, street, ceiling: Math.min(maxPct, maxAmount ?? Infinity, street) };
}
export function assertInvariants(current: number, proposed: number, caps: Caps, currency: Currency, streetCurrency: Currency): void {
  try { assertMinor(current); assertMinor(proposed); } catch (e) { throw new InvariantError((e as Error).message); }
  if (currency !== streetCurrency) throw new InvariantError('Currency mismatch');
  if (proposed <= current) throw new InvariantError('Proposed rent must exceed current rent');
  if (proposed > caps.maxPct) throw new InvariantError('Breaks max_increase_pct');
  if (caps.maxAmount !== null && proposed > caps.maxAmount) throw new InvariantError('Breaks max_increase_amount');
  if (proposed > caps.street) throw new InvariantError('Breaks max_rent_vs_street_pct');
}

const isMoney = (n: number | null): n is number => n !== null && Number.isSafeInteger(n) && n > 0;
const isDate = (s: string | null): s is string => s !== null && isIsoDate(s);

/** Occupancy ratios compare exactly, so 89.99% is never treated as 90%. */
function occupancyModPct(occupied: number, rentable: number): number {
  return ENGINE_CONFIG.occupancyBands.find(b => occupied * 10_000 >= b.atLeastBp * rentable)!.modPct;
}

export function riskScore(l: LeaseInput, increaseBp: number, today: IsoDate): number {
  const r = ENGINE_CONFIG.risk;
  let score = Math.floor((r.increaseMaxPoints * Math.min(increaseBp, r.increaseFullAtBp)) / r.increaseFullAtBp);
  if (!monthsElapsed(l.moveInDate!, today, r.shortStayMonths)) score += r.shortStayPoints;
  if (l.latePaymentLast6m === true) score += r.latePoints;
  if (l.increaseDates.some(x => x <= today && addMonths(x, r.recentIncreaseMonths) > today)) score += r.recentIncreasePoints;
  if (l.riskFlag) score += r.highFrom;
  return Math.min(100, score);
}
export const riskBand = (score: number): RiskBand =>
  score >= ENGINE_CONFIG.risk.highFrom ? 'high' : score >= ENGINE_CONFIG.risk.mediumFrom ? 'medium' : 'low';

export function checkEligibility(l: LeaseInput, s: Settings, today: IsoDate): Skip | null {
  const skip = (reason: SkipReason, detail?: string): Skip => ({ kind: 'skip', leaseId: l.leaseId, reason, detail });
  if (l.siteDataStale) return skip('STALE_DATA');
  if (!l.active) return skip('INACTIVE');
  if (s.excluded_site_ids.includes(l.siteId) || s.excluded_unit_ids.includes(l.unitId) || s.excluded_tenant_ids.includes(l.tenantId)) return skip('EXCLUDED');
  const missing = [
    !isMoney(l.currentRent) && 'current_rent', !isMoney(l.streetRate) && 'street_rate', !isDate(l.moveInDate) && 'move_in_date',
    !(l.billingDay !== null && Number.isInteger(l.billingDay) && l.billingDay >= 1 && l.billingDay <= 31) && 'billing_day',
    s.exclude_delinquent && l.delinquent === null && 'delinquency_status',
    l.increaseDates.some(x => !isIsoDate(x)) && 'rate_history',
    !l.occupancyUnknown && !(Number.isInteger(l.rentable) && l.rentable > 0 && l.occupied >= 0 && l.occupied <= l.rentable) && 'occupancy',
  ].filter(Boolean);
  if (missing.length) return skip('MISSING_DATA', missing.join(', '));
  if (l.held) return skip('HELD_FOR_MEASUREMENT');
  if (s.exclude_delinquent && l.delinquent) return skip('DELINQUENT');
  if (s.exclude_on_active_promo && l.onPromo && (l.promoEndDate === null || l.promoEndDate >= today)) return skip('ACTIVE_PROMO');
  if (!monthsElapsed(l.moveInDate!, today, s.min_months_since_move_in)) return skip('TOO_SOON_SINCE_MOVE_IN');
  if (l.increasePending || l.increaseDates.some(x => x > today)) return skip('INCREASE_ALREADY_PENDING');
  if (l.increaseDates.some(x => !monthsElapsed(x, today, s.min_months_between_increases))) return skip('TOO_SOON_SINCE_INCREASE');
  if (!l.occupancyUnknown && l.occupied * 10_000 < pctToBp(s.occupancy_floor_pct) * l.rentable) return skip('OCCUPANCY_BELOW_FLOOR');
  return null;
}

/** The only place a rent is calculated. Order follows PLAN.md D5: caps, then risk, then rounding. */
export function priceLease(l: LeaseInput, s: Settings, today: IsoDate): EngineResult {
  if (l.currency !== l.streetCurrency) throw new InvariantError('Currency mismatch');
  const ineligible = checkEligibility(l, s, today);
  if (ineligible) return ineligible;
  const current = l.currentRent!, street = l.streetRate!;
  const gap = street - current;
  if (gap <= 0) return { kind: 'skip', leaseId: l.leaseId, reason: 'AT_OR_ABOVE_MARKET' };

  const codes: ReasonCode[] = ['BELOW_MARKET'];
  const occMod = l.occupancyUnknown ? 100 : occupancyModPct(l.occupied, l.rentable);
  if (occMod > 100) codes.push('HIGH_OCCUPANCY');
  if (occMod < 100) codes.push('LOW_OCCUPANCY');
  if (monthsElapsed(l.moveInDate!, today, ENGINE_CONFIG.longTenureMonths)) codes.push('LONG_TENURE');

  const raw = mul(bpOf(gap, pctToBp(s.gap_capture_pct)), ratio(occMod, 100));
  const caps = computeCaps(current, street, s);
  let capped: Ratio = raw;
  const cap = (limit: number | null, code: ReasonCode) => {
    if (limit === null) return;
    const room = ratio(Math.max(0, limit - current));
    if (gt(raw, room)) codes.push(code);
    capped = min(capped, room);
  };
  cap(caps.maxPct, 'CAPPED_BY_MAX_PCT');
  cap(caps.maxAmount, 'CAPPED_BY_MAX_AMOUNT');
  cap(caps.street, 'CAPPED_BY_STREET_RATE');

  const score = riskScore(l, floorNonNegative(mul(capped, ratio(10_000, current))), today);
  const band = riskBand(score);
  if (!s.risk_bands_allowed.includes(band)) return { kind: 'skip', leaseId: l.leaseId, reason: 'RISK_BAND_NOT_ALLOWED', detail: band };
  const reduced = mul(capped, ratio(ENGINE_CONFIG.riskModPct[band], 100));
  if (band !== 'low') codes.push('REDUCED_FOR_RISK');

  const proposed = roundDownTo(current + floorNonNegative(reduced), s.price_format, l.currency);
  const delta = (proposed ?? 0) - current;
  if (proposed === null || delta <= 0 || delta < s.min_increase_amount) return { kind: 'skip', leaseId: l.leaseId, reason: 'BELOW_MIN_INCREASE' };
  assertInvariants(current, proposed, caps, l.currency, l.streetCurrency);
  return {
    kind: 'proposal', leaseId: l.leaseId, currentRent: current, streetRate: street, proposedRent: proposed, delta,
    deltaBp: floorNonNegative(ratio(BigInt(delta) * 10_000n, current)), reasonCodes: codes, riskScore: score, riskBand: band,
    paymentHistoryUnknown: l.latePaymentLast6m === null,
  };
}

export type EditCheck =
  | { ok: true; proposedRent: number }
  | { ok: false; code: 'NOT_ABOVE_CURRENT' | 'ABOVE_CAP' | 'NOT_INTEGER'; maxAllowed: number; limitedBy: ReasonCode | null };
/** Owner edits use the same caps. There is no override. */
export function checkEdit(currentRent: number, streetRate: number, newRent: number, s: Settings): EditCheck {
  const caps = computeCaps(currentRent, streetRate, s);
  const limitedBy: ReasonCode = caps.ceiling === caps.maxPct ? 'CAPPED_BY_MAX_PCT' : caps.ceiling === caps.maxAmount ? 'CAPPED_BY_MAX_AMOUNT' : 'CAPPED_BY_STREET_RATE';
  const maxAllowed = caps.ceiling;
  if (!Number.isSafeInteger(newRent)) return { ok: false, code: 'NOT_INTEGER', maxAllowed, limitedBy: null };
  if (newRent > caps.ceiling) return { ok: false, code: 'ABOVE_CAP', maxAllowed, limitedBy };
  if (newRent <= currentRent) return { ok: false, code: 'NOT_ABOVE_CURRENT', maxAllowed, limitedBy: null };
  return { ok: true, proposedRent: newRent };
}
