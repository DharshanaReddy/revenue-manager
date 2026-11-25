import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as C from '../src/index.ts';

const today = '2026-06-15';
const S = (o: Partial<C.Settings> = {}): C.Settings => ({ ...C.defaultSettings(), ...o });
const L = (o: Partial<C.LeaseInput> = {}): C.LeaseInput => ({
  leaseId: 'l', tenantId: 't', unitId: 'u', unitLabel: 'Unit 214 (10×10)', siteId: 's', unitTypeId: 'ut', active: true, currency: 'GBP',
  currentRent: 9500, streetRate: 12900, streetCurrency: 'GBP', moveInDate: '2022-01-01', billingDay: 1, delinquent: false, latePaymentLast6m: false,
  promoEndDate: null, onPromo: false, increaseDates: [], increasePending: false, held: false, occupied: 94, rentable: 100, siteDataStale: false, ...o,
});
const price = (l: Partial<C.LeaseInput> = {}, s: Partial<C.Settings> = {}) => C.priceLease(L(l), S(s), today);
const ok = (r: C.EngineResult) => { if (r.kind !== 'proposal') throw new Error('skipped ' + r.reason); return r; };
const reason = (r: C.EngineResult) => (r.kind === 'skip' ? r.reason : 'PROPOSED');
const FORMATS = fc.constantFrom<C.PriceFormat>('whole', 'half', 'any', 'ending_95', 'ending_99');

describe('money', () => {
  it('parses exactly and refuses ambiguity', () => {
    expect(C.parseMoney('£1,234.50', 'GBP')).toBe(123450);
    expect(C.parseMoney('95', 'USD')).toBe(9500);
    expect(C.parseMoney('0.29', 'USD')).toBe(29);
    for (const bad of ['', 'abc', '-5', '1.234', '1,23', '1.2.3', '1e3']) expect(C.parseMoney(bad, 'USD')).toBeNull();
    expect(C.parseMoney('500', 'JPY')).toBe(500);
  });
  it('formats per locale', () => {
    expect(C.formatMoney(114000, 'GBP', 'en-GB')).toBe('£1,140');
    expect(C.formatMoney(950, 'USD', 'en-US')).toBe('$9.50');
    expect(C.formatMoney(-5, 'USD', 'en-US')).toBe('-$0.05');
    expect(C.formatMoney(1250, 'EUR', 'de-DE')).toMatch(/12,50\s€/);
  });
  it('never rounds up', () => fc.assert(fc.property(fc.integer({ min: 0, max: 1e8 }), FORMATS, (a, f) => {
    const r = C.roundDownTo(a, f, 'USD');
    if (r !== null) { expect(r).toBeLessThanOrEqual(a); expect(a - r).toBeLessThan(100); }
  })));
});

describe('engine: worked example and bands', () => {
  it('unit 214 becomes £104', () => {
    const r = ok(price());
    // Capped increase is 950 on 9500 = exactly 10%, so 40 x 1000/1500 = 26 points.
    expect(r).toMatchObject({ proposedRent: 10400, delta: 900, riskBand: 'low', riskScore: 26, deltaBp: 947 });
    expect(r.reasonCodes).toEqual(['BELOW_MARKET', 'HIGH_OCCUPANCY', 'LONG_TENURE', 'CAPPED_BY_MAX_PCT']);
  });
  it('risk reduction bites after caps (D5)', () => {
    const r = ok(price({ latePaymentLast6m: true }));
    expect(r).toMatchObject({ proposedRent: 10200, riskBand: 'medium' });
    expect(r.reasonCodes).toContain('REDUCED_FOR_RISK');
  });
  it.each([[90, 1250], [89.99, 1000], [80, 1000], [79.99, 750], [70, 750], [69.99, 500]])('occupancy %s%%', (pct, delta) => {
    expect(ok(price({ currentRent: 100000, streetRate: 102000, occupied: Math.round(pct * 100), rentable: 10000 }, { occupancy_floor_pct: 0, price_format: 'any' })).delta).toBe(delta);
  });
  it('risk bands per preset', () => {
    // 6% cap = 16 points, so late (25) + recent increase (15) = 56, medium.
    const med = { latePaymentLast6m: true, increaseDates: ['2025-05-01'] };
    expect(reason(price(med, C.PRESETS.protect_occupancy))).toBe('RISK_BAND_NOT_ALLOWED');
    expect(reason(price({ ...med, streetRate: 30000 }, C.PRESETS.balanced))).toBe('RISK_BAND_NOT_ALLOWED');
    const r = ok(price({ ...med, streetRate: 30000 }, C.PRESETS.maximize_revenue));
    expect(r.riskBand).toBe('high');
    expect(r.delta).toBe(700); // 15% = 14.25, halved = 7.125, rounded down
  });
  it('unknown payment history adds no points but is flagged', () =>
    expect(ok(price({ latePaymentLast6m: null }))).toMatchObject({ riskScore: 26, paymentHistoryUnknown: true }));
  it('short stay adds points', () => expect(ok(price({ moveInDate: '2025-07-01' })).riskScore).toBe(46));
  it.each<[Partial<C.Settings>, number, C.ReasonCode]>([
    [{ max_increase_pct: 5 }, 9900, 'CAPPED_BY_MAX_PCT'],
    [{ max_increase_amount: 400 }, 9900, 'CAPPED_BY_MAX_AMOUNT'],
    [{ max_rent_vs_street_pct: 76 }, 9800, 'CAPPED_BY_STREET_RATE'],
  ])('cap %o', (s, rent, code) => {
    const r = ok(price({}, s));
    expect(r.proposedRent).toBe(rent);
    expect(r.reasonCodes).toContain(code);
  });
  it('works in a zero-decimal currency', () => expect(ok(price({ currency: 'JPY', streetCurrency: 'JPY' })).proposedRent).toBe(10450));
});

describe('engine: eligibility', () => {
  it.each<[C.SkipReason | 'PROPOSED', Partial<C.LeaseInput>, Partial<C.Settings>]>([
    ['STALE_DATA', { siteDataStale: true }, {}],
    ['INACTIVE', { active: false }, {}],
    ['EXCLUDED', {}, { excluded_site_ids: ['s'] }],
    ['EXCLUDED', {}, { excluded_unit_ids: ['u'] }],
    ['EXCLUDED', {}, { excluded_tenant_ids: ['t'] }],
    ['MISSING_DATA', { currentRent: null }, {}],
    ['MISSING_DATA', { streetRate: null }, {}],
    ['MISSING_DATA', { moveInDate: null }, {}],
    ['MISSING_DATA', { billingDay: null }, {}],
    ['MISSING_DATA', { delinquent: null }, {}],
    ['MISSING_DATA', { rentable: 0 }, {}],
    ['HELD_FOR_MEASUREMENT', { held: true }, {}],
    ['DELINQUENT', { delinquent: true }, {}],
    ['PROPOSED', { delinquent: true }, { exclude_delinquent: false }],
    ['ACTIVE_PROMO', { onPromo: true }, {}],
    ['ACTIVE_PROMO', { onPromo: true, promoEndDate: today }, {}],
    ['PROPOSED', { onPromo: true, promoEndDate: '2026-06-14' }, {}],
    ['TOO_SOON_SINCE_MOVE_IN', { moveInDate: '2025-12-16' }, {}],
    ['PROPOSED', { moveInDate: '2025-12-15' }, {}],
    ['TOO_SOON_SINCE_INCREASE', { increaseDates: ['2025-06-16'] }, {}],
    ['PROPOSED', { increaseDates: ['2025-06-15'] }, {}],
    ['INCREASE_ALREADY_PENDING', { increasePending: true }, {}],
    ['INCREASE_ALREADY_PENDING', { increaseDates: ['2026-07-01'] }, {}],
    ['OCCUPANCY_BELOW_FLOOR', { occupied: 79 }, {}],
    ['AT_OR_ABOVE_MARKET', { streetRate: 9500 }, {}],
    ['BELOW_MIN_INCREASE', { streetRate: 9700 }, {}],
  ])('%s %o %o', (want, l, s) => expect(reason(price(l, s))).toBe(want));
  it('raises on currency mismatch and broken invariants', () => {
    expect(() => price({ streetCurrency: 'USD' })).toThrow(C.InvariantError);
    const caps = C.computeCaps(9500, 12900, S());
    for (const bad of [9500, 9400, 10451, 10000.5]) expect(() => C.assertInvariants(9500, bad, caps, 'GBP', 'GBP')).toThrow(C.InvariantError);
  });
});

describe('engine properties', () => {
  const settings = fc.record({
    gap_capture_pct: fc.integer({ min: 0, max: 100 }),
    max_increase_pct: fc.integer({ min: 1, max: 5000 }).map(x => x / 100),
    max_increase_amount: fc.option(fc.integer({ min: 1, max: 5000 }), { nil: null }),
    max_rent_vs_street_pct: fc.integer({ min: 1, max: 100 }),
    price_format: FORMATS,
    occupancy_floor_pct: fc.constant(0),
    risk_bands_allowed: fc.constant<C.RiskBand[]>(['low', 'medium', 'high']),
  });
  it('every proposal is an integer above current and within every cap', () => {
    let proposals = 0;
    fc.assert(fc.property(settings, fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 1, max: 3e6 }), fc.integer({ min: 0, max: 100 }), fc.boolean(), (s, cur, street, occ, late) => {
      const r = price({ currentRent: cur, streetRate: street, occupied: occ, latePaymentLast6m: late }, s);
      if (r.kind === 'skip') return;
      proposals++;
      expect(Number.isSafeInteger(r.proposedRent)).toBe(true);
      expect(r.proposedRent).toBeGreaterThan(cur);
      expect(BigInt(r.proposedRent) * 10000n <= BigInt(cur) * BigInt(10000 + Math.round(s.max_increase_pct * 100))).toBe(true);
      if (s.max_increase_amount !== null) expect(r.delta).toBeLessThanOrEqual(s.max_increase_amount);
      expect(r.proposedRent * 100).toBeLessThanOrEqual(street * s.max_rent_vs_street_pct);
      expect(r.delta).toBeGreaterThanOrEqual(200);
    }), { numRuns: 3000 });
    expect(proposals).toBeGreaterThan(100);
  });
  it('edits obey the same caps', () => fc.assert(fc.property(settings, fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 1, max: 1e6 }), fc.integer({ min: 0, max: 2e6 }), (s, cur, street, next) => {
    const r = C.checkEdit(cur, street, next, S(s)), caps = C.computeCaps(cur, street, S(s));
    if (r.ok) C.assertInvariants(cur, next, caps, 'USD', 'USD');
    else expect(next <= cur || next > caps.ceiling).toBe(true);
  }), { numRuns: 2000 }));
  it('refused edit states the maximum', () =>
    expect(C.checkEdit(9500, 12900, 12000, S())).toEqual({ ok: false, code: 'ABOVE_CAP', maxAllowed: 10450, limitedBy: 'CAPPED_BY_MAX_PCT' }));
});

describe('forecast', () => {
  it('worked example', () => {
    expect(C.moveOutProbability({ riskBand: 'low', delta: 900, currentRent: 9500 }, C.DEFAULT_MOVE_OUT)).toBe(0.03);
    expect(C.expectedNet12m({ delta: 900, currentRent: 9500, p: 0.03, vacancyMonths: 2 })).toBe(9906); // 104.76 - 5.70
  });
  it('bucket boundary is exact and the top bucket is open', () => {
    const p = (delta: number, currentRent: number) => C.moveOutProbability({ riskBand: 'low', delta, currentRent }, C.DEFAULT_MOVE_OUT);
    expect(p(1000, 10000)).toBe(0.03);
    expect(p(100001, 1000000)).toBe(0.05);
    expect(p(4000, 10000)).toBe(0.08);
  });
  it('is reproducible and ordered', () => {
    const items = Array.from({ length: 40 }, () => ({ delta: 900, currentRent: 9500, riskBand: 'low' as const }));
    const a = C.forecastBatch(items, 'x');
    expect(a).toEqual(C.forecastBatch(items, 'x'));
    for (const r of [a.extraMonthly, a.moveOuts, a.net12m]) expect(r.p10).toBeLessThanOrEqual(r.p90);
    expect(a.extraMonthly.expected).toBe(34920);
    expect(C.forecastBatch([], 'x').net12m).toEqual({ p10: 0, expected: 0, p90: 0 });
  });
  it('what-if leaves its inputs untouched', () => {
    const ls = Object.freeze([Object.freeze(L())]), s = Object.freeze(S());
    expect(C.whatIf(ls, s, today, 'a').proposals).toHaveLength(1);
    expect(C.whatIf(ls, { ...s, max_increase_pct: 5 }, today, 'a').forecast.grossMonthly).toBe(400);
  });
});
