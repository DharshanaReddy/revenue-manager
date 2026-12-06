import { floorNonNegative, mul, ratio, roundDownTo, type Currency, type PriceFormat } from './money.ts';
import { analyzeNoticeStyles, assignStyle } from './notice-styles.ts';
import type { RiskBand } from './pricing-engine.ts';

/**
 * Retention offers (D42). Every figure comes from here: the LLM never prices an offer.
 * Two kinds: a smaller increase for prepaying some months, or a move to a cheaper vacant size.
 */
export const OFFERS_VERSION = 'offers-1.0.0';
export const OFFER_CONFIG = {
  /** Only these tenants are considered. */
  bands: ['medium', 'high'] as readonly RiskBand[],
  /** The offer closes this many days before the new rent starts, so the owner has time to confirm. */
  closeDaysBeforeEffective: 7,
  /** No offer when less than this many days are left before it would close. */
  minOpenDays: 7,
} as const;

export interface PrepayOption { kind: 'prepay'; months: number; newRent: number; upfront: number }
export interface MoveOption { kind: 'move'; unitTypeId: string; label: string; newRent: number }
export type OfferOption = PrepayOption | MoveOption;

export interface OfferInput {
  currency: Currency; priceFormat: PriceFormat;
  currentRent: number; proposedRent: number;
  /** Null when the owner hasn't set them: then there is no prepay offer. */
  prepayMonths: number | null;
  /** Share of the increase the tenant still pays when they prepay, in percent (e.g. 50). */
  prepayKeepPct: number | null;
  /** Vacant sizes at the same site, smaller than the tenant's current one, with today's price for new customers. */
  smallerVacant: { unitTypeId: string; label: string; area: number; streetRate: number | null }[] | null;
  currentArea: number | null;
}

/**
 * Prepay: the new rent keeps `prepayKeepPct` of the increase, rounded down (in the tenant's favour) and never
 * below the current rent. Move: the cheapest smaller vacant size whose price for new customers is below the
 * tenant's new rent, at that price. An option that saves the tenant nothing is left out.
 */
export function priceOffer(x: OfferInput): OfferOption[] {
  const out: OfferOption[] = [];
  const delta = x.proposedRent - x.currentRent;
  if (delta <= 0) return out;
  if (x.prepayMonths && x.prepayKeepPct !== null) {
    const keep = floorNonNegative(mul(ratio(delta), ratio(Math.round(x.prepayKeepPct * 100), 10_000)));
    const newRent = Math.max(x.currentRent, roundDownTo(x.currentRent + keep, x.priceFormat, x.currency) ?? x.currentRent);
    if (newRent < x.proposedRent) out.push({ kind: 'prepay', months: x.prepayMonths, newRent, upfront: newRent * x.prepayMonths });
  }
  if (x.smallerVacant && x.currentArea !== null) {
    const best = x.smallerVacant
      .filter(t => t.area < x.currentArea! && t.streetRate !== null && t.streetRate > 0 && t.streetRate < x.proposedRent)
      .sort((a, b) => a.streetRate! - b.streetRate! || b.area - a.area || a.unitTypeId.localeCompare(b.unitTypeId))[0];
    if (best) out.push({ kind: 'move', unitTypeId: best.unitTypeId, label: best.label, newRent: best.streetRate! });
  }
  return out;
}

/** Offered or not, assigned like notice styles: balanced within each stratum, ties by a seeded coin. */
export function assignOffer(counts: { offered: number; notOffered: number }, seed: string): 'offered' | 'not_offered' {
  return assignStyle({ plain: counts.offered, value: counts.notOffered }, `offer:${seed}`) === 'plain' ? 'offered' : 'not_offered';
}

export interface OfferOutcome { group: 'offered' | 'not_offered'; movedOut: boolean }
export interface OfferAnalysis {
  status: 'not_enough_data' | 'no_clear_difference' | 'offers_better' | 'no_offers_better';
  offered: { n: number; rate: number }; notOffered: { n: number; rate: number };
  /** Offered rate minus not-offered rate, in percentage points, with a 90% interval. */
  diffPts: number; ci90: [number, number];
}
/**
 * Move-outs within 90 days, offered against not offered. Everyone assigned counts, whether or not they took
 * the offer, so the comparison measures making offers, not who chose to accept.
 */
export function analyzeOffers(rows: readonly OfferOutcome[], min = 40): OfferAnalysis {
  // "value" stands for offered, "plain" for not offered, so the same tested interval is used.
  const a = analyzeNoticeStyles(rows.map(r => ({ style: r.group === 'offered' ? 'value' : 'plain', movedOut: r.movedOut })), min);
  const status = a.status === 'value_better' ? 'offers_better' : a.status === 'plain_better' ? 'no_offers_better' : a.status;
  return { status, offered: a.value, notOffered: a.plain, diffPts: a.diffPts, ci90: a.ci90 };
}
