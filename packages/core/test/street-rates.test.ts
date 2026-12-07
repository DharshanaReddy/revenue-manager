import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { competitorFlag, defaultBand, isFreshCompetitorPrice, medianOf, priceStreetRate, roundUpTo, type StreetInput, type StreetSettings } from '../src/index.ts';

const S: StreetSettings = { maxWeekPct: 3, minChangePct: 0.5, priceFormat: 'whole' };
const base = (o: Partial<StreetInput> = {}): StreetInput => ({ current: 12900, currency: 'GBP', occupied: 96, rentable: 100, before: null, avgDaysVacant: null, enquiries: null, min: 9000, max: 16000, ...o });

describe('competitor prices (D45-D46)', () => {
  it('nudge a price more than 10% from their median, within the same weekly cap', () => {
    // 85% full: no other signal. Median of 11000, 11500, 11000 is 11000; 12900 is 17% above.
    expect(priceStreetRate(base({ occupied: 85, competitors: [11000, 11500, 11000] }), S)).toMatchObject({ kind: 'change', proposed: 12800, reasons: ['ABOVE_COMPETITORS'] });
    expect(priceStreetRate(base({ occupied: 85, competitors: [15000] }), S)).toMatchObject({ kind: 'change', proposed: 13000, reasons: ['BELOW_COMPETITORS'] });
    expect(priceStreetRate(base({ occupied: 85, competitors: [13500] }), S)).toMatchObject({ kind: 'hold', reason: 'NO_SIGNAL' });
    expect(priceStreetRate(base({ occupied: 85, competitors: [] }), S)).toMatchObject({ kind: 'hold', reason: 'NO_SIGNAL' });
    // Still inside the owner's band.
    expect(priceStreetRate(base({ occupied: 85, competitors: [15000], max: 12900 }), S)).toMatchObject({ kind: 'hold', reason: 'AT_LIMIT' });
  });
  it('flag an increase above the cheapest fresh price, and change nothing', () => {
    expect(competitorFlag(10500, [10000, 12000])).toBe(10000);
    expect(competitorFlag(10000, [10000, 12000])).toBeNull();
    expect(competitorFlag(10000, [])).toBeNull();
    expect(medianOf([3, 1, 2, 10])).toBe(2);
  });
  it('count for 60 days, and never from the future', () => {
    expect(isFreshCompetitorPrice('2026-10-08', '2026-12-07')).toBe(true);
    expect(isFreshCompetitorPrice('2026-10-07', '2026-12-07')).toBe(false);
    expect(isFreshCompetitorPrice('2026-12-08', '2026-12-07')).toBe(false);
  });
});

describe('street-rate engine', () => {
  it('raises a full unit type, capped at the weekly limit and rounded towards today', () => {
    const r = priceStreetRate(base({ before: { occupied: 92, rentable: 100 }, enquiries: { last30: 30, prior30: 20 } }), S);
    expect(r).toMatchObject({ kind: 'change', proposed: 13200, reasons: expect.arrayContaining(['HIGH_OCCUPANCY', 'FILLING_UP', 'MORE_ENQUIRIES', 'CAPPED_WEEKLY']) });
    if (r.kind === 'change') expect(r.delta * 10_000).toBeLessThanOrEqual(300 * 12900);
  });
  it('cuts an emptying one, and holds a middling one', () => {
    expect(priceStreetRate(base({ occupied: 65, avgDaysVacant: 90 }), S)).toMatchObject({ kind: 'change', proposed: 12600, reasons: expect.arrayContaining(['LOW_OCCUPANCY', 'LONG_VACANCY', 'CAPPED_WEEKLY']) });
    expect(priceStreetRate(base({ occupied: 85 }), S)).toEqual({ kind: 'hold', reason: 'NO_SIGNAL', occupancyBp: 8500 });
  });
  it('stays inside the owner\'s band, and approaches a band set away from today at the weekly pace', () => {
    expect(priceStreetRate(base({ max: 13000 }), S)).toMatchObject({ kind: 'change', proposed: 13000, reasons: expect.arrayContaining(['AT_MAX']) });
    expect(priceStreetRate(base({ max: 12900 }), S)).toEqual({ kind: 'hold', reason: 'AT_LIMIT', occupancyBp: 9600 });
    const far = priceStreetRate(base({ max: 10000 }), S);
    expect(far).toMatchObject({ kind: 'change', proposed: 12600 });
  });
  it('holds tiny changes, missing rates and empty types', () => {
    expect(priceStreetRate(base({ current: 400, occupied: 91 }), S)).toMatchObject({ kind: 'hold', reason: 'SMALL_CHANGE' });
    expect(priceStreetRate(base({ current: null }), S)).toMatchObject({ kind: 'hold', reason: 'NO_RATE' });
    expect(priceStreetRate(base({ rentable: 0, occupied: 0 }), S)).toMatchObject({ kind: 'hold', reason: 'NO_UNITS' });
    expect(priceStreetRate(base({ min: 14000, max: 13000 }), S)).toMatchObject({ kind: 'hold', reason: 'BAD_LIMITS' });
  });
  it('never breaks the weekly cap or moves the wrong way, for any input (property test)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 100, max: 100_000 }), fc.integer({ min: 1, max: 500 }), fc.integer({ min: 0, max: 500 }), fc.option(fc.integer({ min: 0, max: 400 }), { nil: null }),
      fc.option(fc.integer({ min: 0, max: 200 }), { nil: null }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 0, max: 200 }), fc.integer({ min: 50, max: 150 }), fc.integer({ min: 100, max: 200 }),
      fc.constantFrom<StreetSettings['priceFormat']>('whole', 'half', 'any', 'ending_95', 'ending_99'), fc.integer({ min: 1, max: 10 }),
      (current, rentable, occRaw, wasRaw, days, last30, prior30, minPct, maxPct, priceFormat, cap) => {
        const occupied = occRaw % (rentable + 1);
        const x = base({ current, rentable, occupied, before: wasRaw === null ? null : { occupied: wasRaw % (rentable + 1), rentable }, avgDaysVacant: days, enquiries: { last30, prior30 }, competitors: [Math.floor((current * maxPct) / 130)], min: Math.floor((current * minPct) / 100), max: Math.floor((current * maxPct) / 100) });
        const r = priceStreetRate(x, { maxWeekPct: cap, minChangePct: 0.5, priceFormat });
        if (r.kind !== 'change') return;
        expect(Math.abs(r.delta) * 100).toBeLessThanOrEqual(cap * current);
        expect(r.delta).not.toBe(0);
      }), { numRuns: 3000 });
  });
  it('rounds up to the price grid and has a ±15% default band', () => {
    expect(roundUpTo(12950, 'whole', 'GBP')).toBe(13000);
    expect(roundUpTo(13000, 'whole', 'GBP')).toBe(13000);
    expect(roundUpTo(12996, 'ending_95', 'GBP')).toBe(13095);
    expect(defaultBand(10000)).toEqual({ min: 8500, max: 11500 });
  });
});
