import { describe, expect, it } from 'vitest';
import { areaOf, mixMetrics, mixSuggestions, paybackMonths, type MixType } from '../src/index.ts';

const t = (o: Partial<MixType>): MixType => ({ unitTypeId: 'x', label: '10×10', area: 100, streetRate: 12900, units: 20, occupied: 19, monthly: [9500, 9600, 9700], sixMonthsAgoBp: 9000, avgDaysVacant: 5, rentRoll: 19 * 11000, unmetEnquiries: null, ...o });

describe('unit mix', () => {
  it('reads unit areas from labels or area text', () => {
    expect(areaOf('10×20', null)).toBe(200);
    expect(areaOf('5 x 10', null)).toBe(50);
    expect(areaOf('Locker', '25 sq ft')).toBe(25);
    expect(areaOf('Locker', null)).toBeNull();
  });
  it('flags only types that stayed full or empty for three months, and works out the trend and revenue per area', () => {
    expect(mixMetrics(t({}))).toMatchObject({ occupancyBp: 9500, trendPts: 5, revenuePerArea: 105, flag: 'persistently_full' });
    expect(mixMetrics(t({ monthly: [9500, 9400, 9700] })).flag).toBeNull();
    expect(mixMetrics(t({ monthly: [null, 9600, 9700] })).flag).toBeNull();
    expect(mixMetrics(t({ monthly: [6000, 6500, 7000], occupied: 12 })).flag).toBe('persistently_empty');
  });
  it('suggests splitting an empty size into a full one when it divides evenly, with the money worked out and stated', () => {
    const full = t({ unitTypeId: 'f', label: '10×10', area: 100, streetRate: 12900, units: 20, occupied: 20 });
    const empty = t({ unitTypeId: 'e', label: '10×20', area: 200, streetRate: 21000, units: 10, occupied: 6, monthly: [6000, 6000, 6000] });
    const odd = t({ unitTypeId: 'o', label: '10×15', area: 150, streetRate: 16500, units: 10, occupied: 6, monthly: [6000, 6000, 6000] });
    const [s, ...rest] = mixSuggestions([full, empty, odd]);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ fromLabel: '10×20', toLabel: '10×10', convert: 2, into: 4, monthlyBefore: Math.round(2 * 21000 * 0.6), monthlyAfter: Math.round(4 * 12900 * 0.95) });
    expect(s!.monthlyDifference).toBe(s!.monthlyAfter - s!.monthlyBefore);
    expect(s!.assumptions.join(' ')).toMatch(/not included/);
    expect(paybackMonths(300_000, s!.monthlyDifference)).toBe(Math.ceil(300_000 / s!.monthlyDifference));
    expect(paybackMonths(1000, -5)).toBeNull();
  });
  it('suggests nothing when nothing is persistently full', () => {
    expect(mixSuggestions([t({ unitTypeId: 'f', monthly: [9000, 9000, 9000] }), t({ unitTypeId: 'e', label: '10×20', area: 200, monthly: [6000, 6000, 6000], occupied: 12 })])).toEqual([]);
  });
});
