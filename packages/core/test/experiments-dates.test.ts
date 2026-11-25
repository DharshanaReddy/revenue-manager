import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as C from '../src/index.ts';

describe('experiments', () => {
  const cands = Array.from({ length: 600 }, (_, i) => ({ tenantId: `t${i}`, stratum: `s${i % 7}`, wasControlLastWindow: false }));
  it('hits the share overall and within strata, reproducibly', () => fc.assert(fc.property(fc.string(), fc.constantFrom(5, 10, 20, 50), (seed, pct) => {
    const a = C.assignHoldout(cands, pct, seed);
    expect(a).toEqual(C.assignHoldout([...cands].reverse(), pct, seed));
    expect(Math.abs(a.filter(x => x.group === 'control').length - 6 * pct)).toBeLessThanOrEqual(1);
    for (let k = 0; k < 7; k++) {
      const s = a.filter(x => x.stratum === `s${k}`);
      expect(Math.abs(s.filter(x => x.group === 'control').length - (s.length * pct) / 100)).toBeLessThanOrEqual(1.000001);
    }
  }), { numRuns: 60 }));
  it('gives every tenant a similar chance', () => {
    const hits = new Array<number>(50).fill(0);
    for (let k = 0; k < 2000; k++)
      for (const a of C.assignHoldout(cands.slice(0, 50), 10, `k${k}`))
        if (a.group === 'control') { const i = Number(a.tenantId.slice(1)); hits[i] = hits[i]! + 1; }
    for (const h of hits) { expect(h).toBeGreaterThan(130); expect(h).toBeLessThan(270); }
  });
  it('never repeats a control and flags forced assignments', () => {
    const r = C.assignHoldout(cands.map(c => ({ ...c, wasControlLastWindow: true })), 50, 'x');
    expect(r.every(a => a.group === 'treatment' && !a.randomized)).toBe(true);
  });
  const synth = (n: number, lift: number, outT: number, outC: number): C.TenantOutcome[] => {
    const g = C.createRng('synth' + n + lift);
    return Array.from({ length: n }, (_, i) => {
      const c = i % 5 === 0, out = g() < (c ? outC : outT), noise = Math.round((g() - 0.5) * 400);
      return {
        tenantId: `${i}`, group: c ? 'control' : 'treatment', randomized: true, leases: 1, baselineMonthly: 10000, months: 6,
        billed: out ? 20000 : (10000 + (c ? 0 : lift) + noise) * 6, leasesMovedOut: out ? 1 : 0, actuallyRaised: !c,
      };
    });
  };
  it('recovers a known lift', () => {
    const a = C.analyzeHoldout(synth(3000, 900, 0, 0), 'x');
    expect(a.status).toBe('conclusive');
    expect(Math.abs(a.liftPerLeaseMonth! - 900)).toBeLessThan(20);
  });
  it('counts revenue lost to move-outs', () => {
    const a = C.analyzeHoldout(synth(5000, 500, 0.2, 0.05), 'x', 500);
    expect(a.liftPerLeaseMonth!).toBeLessThan(0);
    expect(a.moveOutRate!.diff).toBeGreaterThan(0.1);
  });
  it('withholds figures without enough data and ignores forced rows', () => {
    expect(C.analyzeHoldout(synth(100, 900, 0, 0), 'x')).not.toHaveProperty('totalLiftMonthly');
    expect(C.analyzeHoldout(synth(1000, 900, 0, 0).map(x => ({ ...x, randomized: false })), 'x').status).toBe('not_enough_data');
  });
  it('identical groups are inconclusive', () => {
    const half = synth(400, 0, 0.1, 0.1);
    const rows = [...half.map(x => ({ ...x, group: 'treatment' as const })), ...half.map(x => ({ ...x, tenantId: 'c' + x.tenantId, group: 'control' as const }))];
    expect(C.analyzeHoldout(rows, 'y')).toMatchObject({ status: 'inconclusive', liftPerLeaseMonth: 0 });
  });
  it('calibration shrinks, clamps and needs a minimum', () => {
    const T = C.DEFAULT_MOVE_OUT;
    expect(C.calibrate(T, { low: { treated: 99, treatedOut: 50, control: 30, controlOut: 0, priorMean: 0.03 } }, 'v2')).toBe(T);
    const up = C.calibrate(T, { low: { treated: 900, treatedOut: 90, control: 100, controlOut: 1, priorMean: 0.03 } }, 'v2');
    expect(up.p.low[1]!).toBeGreaterThan(0.03);
    expect(up.p.low[1]!).toBeLessThan(0.09);
    expect(up.p.medium).toEqual(T.p.medium);
    const neg = C.calibrate(T, { low: { treated: 9000, treatedOut: 0, control: 1000, controlOut: 500, priorMean: 0.03 } }, 'v3');
    expect(Math.min(...neg.p.low)).toBe(0);
    expect(T.p.low[1]).toBe(0.03);
  });
});

describe('dates', () => {
  const e = (noticeDate: string, noticeDays: number, billingDay: number, align = true) => C.effectiveDate({ noticeDate, noticeDays, billingDay, align });
  it.each<[string, number, number, string]>([
    ['2026-01-01', 30, 31, '2026-01-31'], ['2026-01-02', 30, 31, '2026-02-28'], ['2028-01-30', 30, 29, '2028-02-29'],
    ['2026-01-30', 30, 1, '2026-03-01'], ['2026-12-05', 30, 1, '2027-02-01'], ['2026-04-01', 30, 31, '2026-05-31'], ['2028-02-01', 28, 29, '2028-02-29'],
  ])('%s +%i billing %i', (n, k, b, want) => expect(e(n, k, b)).toBe(want));
  it('no alignment', () => expect(e('2028-02-28', 2, 1, false)).toBe('2028-03-01'));
  it('never earlier than the notice period', () => fc.assert(fc.property(fc.integer({ min: 0, max: 4000 }), fc.integer({ min: 1, max: 120 }), fc.integer({ min: 1, max: 31 }), (o, n, b) => {
    const nd = C.addDays('2024-01-01', o), r = e(nd, n, b);
    expect(r >= C.addDays(nd, n)).toBe(true);
    expect(r <= C.addDays(nd, n + 31)).toBe(true);
  })));
  it('uses the site date, not UTC', () => {
    const t = new Date('2026-03-01T03:00:00Z');
    expect(C.localDate(t, 'America/New_York')).toBe('2026-02-28');
    expect(C.localDate(t, 'Australia/Sydney')).toBe('2026-03-01');
  });
  it('sends at 09:00 local across DST and skips weekends', () => {
    expect(C.noticeSendAt(new Date('2026-03-06T15:00:00Z'), 'America/New_York').toISOString()).toBe('2026-03-09T13:00:00.000Z');
    expect(C.noticeSendAt(new Date('2026-10-23T12:00:00Z'), 'Europe/London').toISOString()).toBe('2026-10-26T09:00:00.000Z');
  });
  it('month arithmetic clamps', () => {
    expect(C.addMonths('2024-08-31', 6)).toBe('2025-02-28');
    expect(C.isIsoDate('2026-02-29')).toBe(false);
  });
});

describe('settings', () => {
  it('defaults match the spec', () => expect(C.defaultSettings()).toMatchObject({ goal: 'balanced', ...C.PRESETS.balanced, enabled: false, mode: 'shadow', holdout_pct: 10, notice_days: null, approval_expiry_days: 7 }));
  it('rejects bad values', () => {
    for (const bad of [{ max_increase_pct: 0 }, { max_increase_pct: 10.001 }, { max_rent_vs_street_pct: 101 }, { holdout_pct: -1 }, { min_increase_amount: 1.5 }, { surprise: 1 }])
      expect(C.SettingsSchema.safeParse(bad).success).toBe(false);
  });
  it('presets apply', () => expect(C.applyPreset(C.defaultSettings(), 'protect_occupancy').max_increase_pct).toBe(6));
});
