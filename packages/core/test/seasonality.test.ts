import { describe, expect, it } from 'vitest';
import { forecastBatch, highMonths, NEUTRAL, seasonalAdjust, seasonalProfile, type ForecastItem } from '../src/index.ts';

/** 100 tenants in place for 3 years; each year 2 leave every month, except 8 in September. */
function synthetic(years = 3, start = 2023) {
  const leases: { moveIn: string; moveOut: string | null }[] = [];
  for (let i = 0; i < 100; i++) leases.push({ moveIn: `${start - 1}-06-15`, moveOut: null });
  for (let y = 0; y < years; y++) for (let m = 1; m <= 12; m++) {
    const n = m === 9 ? 8 : 2;
    for (let k = 0; k < n; k++) leases.push({ moveIn: `${start - 1}-06-15`, moveOut: `${start + y}-${String(m).padStart(2, '0')}-${String(10 + k).padStart(2, '0')}` });
  }
  return leases;
}

describe('seasonal profile', () => {
  it('finds the month that spikes, normalized so the average month is 1.0', () => {
    const p = seasonalProfile(synthetic(), '2026-01-15');
    expect(p.neutral).toBe(false);
    expect(p.months).toBeGreaterThanOrEqual(24);
    const avg = p.factors.reduce((a, b) => a + b, 0) / 12;
    expect(avg).toBeCloseTo(1, 2);
    expect(p.factors[8]).toBeGreaterThan(2.5); // September
    expect(Math.max(...p.factors.filter((_, i) => i !== 8))).toBeLessThan(1);
    expect([...highMonths(p, 1.2)]).toEqual([9]);
  });
  it('is neutral, and says so, with less than the required history', () => {
    const p = seasonalProfile(synthetic(1, 2025), '2026-01-15');
    expect(p.neutral).toBe(true);
    expect(p.factors).toEqual(NEUTRAL.factors);
    expect(seasonalProfile([], '2026-01-15')).toEqual(NEUTRAL);
    expect(seasonalProfile(synthetic(3).filter(l => !l.moveOut), '2026-01-15')).toMatchObject({ neutral: true, neutralReason: 'no_move_outs' });
    expect(p.neutralReason).toBe('short_history');
    expect([...highMonths(p, 1.2, [7])]).toEqual([7]); // owner blackouts still apply
  });
  it('ignores the incomplete current month and bad dates', () => {
    // Leaving during the current, unfinished month counts the same as still being there.
    const base = seasonalProfile([...synthetic(), { moveIn: '2022-06-15', moveOut: null }], '2026-01-15');
    const more = seasonalProfile([...synthetic(), { moveIn: '2022-06-15', moveOut: '2026-01-05' }, { moveIn: 'nonsense', moveOut: null }], '2026-01-15');
    expect(more.factors).toEqual(base.factors);
  });
});

describe('shift or defer (D37)', () => {
  const high = new Set([8]);
  it('leaves other months alone', () => expect(seasonalAdjust('2026-07-01', 1, true, high, 45)).toEqual({ kind: 'ok', date: '2026-07-01' }));
  it('moves later, to the first billing date after the high month, within the limit', () => {
    expect(seasonalAdjust('2026-08-01', 1, true, high, 45)).toEqual({ kind: 'shift', date: '2026-09-01', from: '2026-08-01' });
    expect(seasonalAdjust('2026-08-17', 15, true, high, 45)).toEqual({ kind: 'shift', date: '2026-09-15', from: '2026-08-17' });
    expect(seasonalAdjust('2026-08-20', 1, false, high, 45)).toEqual({ kind: 'shift', date: '2026-09-01', from: '2026-08-20' });
  });
  it('at the boundary: exactly the maximum delay shifts, one day more defers', () => {
    expect(seasonalAdjust('2026-08-01', 15, true, high, 45)).toEqual({ kind: 'shift', date: '2026-09-15', from: '2026-08-01' });
    expect(seasonalAdjust('2026-08-01', 15, true, high, 44)).toEqual({ kind: 'defer', month: 8 });
  });
  it('defers across back-to-back high months, and when every month is high', () => {
    expect(seasonalAdjust('2026-08-01', 1, true, new Set([8, 9]), 45)).toEqual({ kind: 'defer', month: 8 });
    expect(seasonalAdjust('2026-08-01', 1, true, new Set([8, 9]), 61)).toEqual({ kind: 'shift', date: '2026-10-01', from: '2026-08-01' });
    expect(seasonalAdjust('2026-08-01', 1, true, new Set([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]), 400)).toEqual({ kind: 'defer', month: 8 });
    expect(seasonalAdjust('2026-12-01', 1, true, new Set([12]), 45)).toEqual({ kind: 'shift', date: '2027-01-01', from: '2026-12-01' });
  });
});

describe('forecast', () => {
  it('multiplies the move-out chance by the seasonal factor, and is unchanged without one', () => {
    const items: ForecastItem[] = Array.from({ length: 200 }, () => ({ delta: 900, currentRent: 9500, riskBand: 'medium' as const }));
    const plain = forecastBatch(items, 's'), same = forecastBatch(items.map(i => ({ ...i, seasonalFactor: 1 })), 's');
    expect(same).toEqual(plain);
    const spiky = forecastBatch(items.map(i => ({ ...i, seasonalFactor: 2 })), 's');
    expect(spiky.moveOuts.expected).toBeGreaterThan(plain.moveOuts.expected * 1.7);
    expect(spiky.extraMonthly.expected).toBeLessThan(plain.extraMonthly.expected);
  });
});
