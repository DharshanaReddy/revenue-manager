import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { analyzeOffers, assignOffer, priceOffer, type OfferInput } from '../src/index.ts';

const base: OfferInput = { currency: 'GBP', priceFormat: 'whole', currentRent: 10_000, proposedRent: 11_000, prepayMonths: 6, prepayKeepPct: 50, smallerVacant: null, currentArea: null };

describe('retention offers', () => {
  it('prepay keeps the chosen share of the increase, rounded in the tenant\'s favour', () => {
    expect(priceOffer(base)).toEqual([{ kind: 'prepay', months: 6, newRent: 10_500, upfront: 63_000 }]);
    expect(priceOffer({ ...base, prepayKeepPct: 33.33 })[0]).toMatchObject({ newRent: 10_300 });
  });
  it('makes no prepay offer until the owner sets the terms', () => {
    expect(priceOffer({ ...base, prepayMonths: null })).toEqual([]);
    expect(priceOffer({ ...base, prepayKeepPct: null })).toEqual([]);
  });
  it('offers the cheapest smaller vacant size priced below the new rent', () => {
    const smallerVacant = [
      { unitTypeId: 'a', label: '5×10', area: 50, streetRate: 7_000 },
      { unitTypeId: 'b', label: '5×5', area: 25, streetRate: 4_500 },
      { unitTypeId: 'c', label: '10×20', area: 200, streetRate: 3_000 },
      { unitTypeId: 'd', label: '5×8', area: 40, streetRate: null },
    ];
    expect(priceOffer({ ...base, prepayMonths: null, smallerVacant, currentArea: 100 })).toEqual([{ kind: 'move', unitTypeId: 'b', label: '5×5', newRent: 4_500 }]);
    expect(priceOffer({ ...base, prepayMonths: null, smallerVacant: [{ unitTypeId: 'x', label: '5×10', area: 50, streetRate: 12_000 }], currentArea: 100 })).toEqual([]);
  });
  it('never prices a prepay offer below the current rent or at or above the new rent', () => {
    fc.assert(fc.property(fc.integer({ min: 100, max: 1_000_000 }), fc.integer({ min: 1, max: 200_000 }), fc.integer({ min: 0, max: 9900 }), fc.constantFrom('whole', 'half', 'any', 'ending_95', 'ending_99'),
      (cur, d, keepBp, fmt) => {
        for (const o of priceOffer({ ...base, currentRent: cur, proposedRent: cur + d, prepayKeepPct: keepBp / 100, priceFormat: fmt as OfferInput['priceFormat'] })) {
          expect(o.newRent).toBeGreaterThanOrEqual(cur);
          expect(o.newRent).toBeLessThan(cur + d);
          if (o.kind === 'prepay') expect(o.upfront).toBe(o.newRent * 6);
        }
      }), { numRuns: 2000 });
  });
  it('assigns groups in balance and compares everyone assigned', () => {
    expect(assignOffer({ offered: 3, notOffered: 5 }, 's')).toBe('offered');
    expect(assignOffer({ offered: 5, notOffered: 3 }, 's')).toBe('not_offered');
    expect(assignOffer({ offered: 2, notOffered: 2 }, 's')).toBe(assignOffer({ offered: 2, notOffered: 2 }, 's'));
    const rows = [...Array(100)].flatMap((_, i) => [{ group: 'offered' as const, movedOut: i < 5 }, { group: 'not_offered' as const, movedOut: i < 25 }]);
    const a = analyzeOffers(rows);
    expect(a.status).toBe('offers_better');
    expect(a.offered).toMatchObject({ n: 100, rate: 0.05 });
    expect(analyzeOffers(rows.slice(0, 20)).status).toBe('not_enough_data');
  });
});
