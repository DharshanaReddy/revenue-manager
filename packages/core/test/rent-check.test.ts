import { describe, expect, it } from 'vitest';
import { applyPreset, defaultSettings, detectColumns, guessDateOrder, parseAmount, parseDate, runRentCheck, sampleRentRoll, type Cell, type RentCheckResult } from '../src/index.ts';

const TODAY = '2026-12-03';
const ok = (r: ReturnType<typeof runRentCheck>): RentCheckResult => { if ('problem' in r) throw new Error(r.problem); return r; };

describe('reading rent rolls', () => {
  it('reads amounts with symbols, codes, thousands separators and decimal commas', () => {
    const cases: [Cell, number | null][] = [['£95', 9500], ['95.00', 9500], ['$1,234.50', 123450], ['1.234,50', 123450], ['95,5', 9550], ['1,234', 123400], ['GBP 95.00', 9500], [' €  129 ', 12900], [95, 9500], [95.5, 9550], ['', null], ['n/a', null], ['-5', null], [0, null], [null, null], ['12.345.678', 1234567800]];
    for (const [v, want] of cases) expect([v, parseAmount(v, 'GBP')]).toEqual([v, want]);
    expect(parseAmount('1500', 'JPY')).toBe(1500);
  });
  it('reads dates in either order, and guesses the order only when the file shows it', () => {
    expect(parseDate('2024-03-01', 'DMY')).toBe('2024-03-01');
    expect(parseDate('01/03/2024', 'DMY')).toBe('2024-03-01');
    expect(parseDate('01/03/2024', 'MDY')).toBe('2024-01-03');
    expect(parseDate('1.3.24', 'DMY')).toBe('2024-03-01');
    expect(parseDate('31/02/2024', 'DMY')).toBeNull();
    expect(parseDate(new Date(Date.UTC(2024, 2, 1)), 'MDY')).toBe('2024-03-01');
    expect(guessDateOrder(['01/02/2024', '25/02/2024'])).toBe('DMY');
    expect(guessDateOrder(['02/25/2024'])).toBe('MDY');
    expect(guessDateOrder(['01/02/2024'])).toBeNull();
  });
  it('detects common column names and never maps personal columns', () => {
    const h = ['Unit #', 'Tenant Name', 'Email', 'Phone', 'Unit Size', 'Monthly Rent', 'Street Rate', 'Move-In Date', 'Last ECRI', 'Status', 'Street Address', 'Past Due'];
    const d = detectColumns(h);
    expect(d.mapping).toEqual({ unit: 0, unit_type: 4, current_rent: 5, street_rate: 6, move_in_date: 7, last_increase_date: 8, status: 9, delinquent: 11 });
    expect(d.personal).toEqual([1, 2, 3, 10]);
    expect(detectColumns(['Unit', 'Rate']).mapping).toEqual({ unit: 0, current_rent: 1 });
  });
});

describe('the check', () => {
  const s = sampleRentRoll(TODAY);
  const mapping = detectColumns(s.headers).mapping;
  const run = (o: Partial<Parameters<typeof runRentCheck>[0]> = {}) => ok(runRentCheck({ ...s, mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY, ...o }));

  it('the headline is exactly the sum of capped engine results with the Balanced preset', () => {
    const r = run();
    expect(r.priced).toBeGreaterThan(10);
    expect(r.addMonthly).toBe(r.byType.reduce((a, t) => a + t.addMonthly, 0));
    expect(r.addYearly).toBe(r.addMonthly * 12);
    expect(r.maxIncreasePct).toBe(10);
    for (const o of r.top) expect(o.proposed).toBeLessThanOrEqual(Math.floor(o.current * 1.1));
    expect(r.top.length).toBeLessThanOrEqual(10);
    expect(r.gapMonthly).toBeGreaterThan(r.addMonthly);
    expect(applyPreset(defaultSettings(), 'balanced').max_increase_pct).toBe(10);
  });
  it('knows occupancy from vacant rows; without them says so and stays neutral', () => {
    expect(run().occupancyKnown).toBe(true);
    const occupiedOnly = { ...s, rows: s.rows.filter(r => r[6] !== 'Vacant') };
    const r = ok(runRentCheck({ ...occupiedOnly, mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY }));
    expect(r.occupancyKnown).toBe(false);
    expect(r.assumptions.join(' ')).toMatch(/occupancy is unknown/);
    expect(r.skipped.find(k => k.reason === 'OCCUPANCY_BELOW_FLOOR')).toBeUndefined();
  });
  it('missing columns are explained skips, never filled in', () => {
    const noMoveIn = { ...mapping }; delete noMoveIn.move_in_date;
    const r = run({ mapping: noMoveIn });
    expect(r.addMonthly).toBe(0);
    expect(r.skipped[0]).toMatchObject({ reason: 'MISSING_DATA', count: r.occupied });
    expect(r.assumptions.join(' ')).toMatch(/no move-in dates/);
    const noStreet = { ...mapping }; delete noStreet.street_rate;
    expect(runRentCheck({ ...s, mapping: noStreet, currency: 'GBP', dateOrder: 'DMY', today: TODAY })).toEqual({ problem: expect.stringMatching(/street or web rate/) });
  });
  it('personal-data columns never reach the results', () => {
    const headers = ['Unit', 'Tenant name', 'Email', 'Size', 'Rent', 'Street rate', 'Move in', 'Status'];
    // 4 of 5 units let, so the 80% occupancy floor is met.
    const rows: Cell[][] = [['A1', 'Priya Secret', 'priya@example.test', '10×10', '100', '130', '2020-01-01', 'Occupied'], ...['A2', 'A3', 'A4'].map(u => [u, 'Sam Other', 'sam@example.test', '10×10', '130', '130', '2020-01-01', 'Occupied']), ['A5', '', '', '10×10', '', '130', '', 'Vacant']];
    const d = detectColumns(headers);
    const r = ok(runRentCheck({ headers, rows, mapping: d.mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY }));
    expect(r.priced).toBe(1);
    expect(JSON.stringify(r)).not.toMatch(/Priya|example\.test/);
  });
  it('blank rows are ignored and unreadable rents are counted as skipped', () => {
    const headers = ['Unit', 'Rent', 'Street rate', 'Move in'];
    const r = ok(runRentCheck({ headers, rows: [['1', 'abc', '100', '2020-01-01'], [null, '', null, ''], ['2', '80', '100', '2020-01-01']], mapping: detectColumns(headers).mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY }));
    expect(r.rows).toBe(2);
    expect(r.skipped).toEqual(expect.arrayContaining([{ reason: 'BAD_AMOUNT', label: "rent we couldn't read", count: 1 }]));
  });
  it('is deterministic and handles a large file quickly', () => {
    expect(run()).toEqual(run());
    const big = { headers: s.headers, rows: Array.from({ length: 20_000 }, (_, i) => s.rows[i % s.rows.length]!.map((c, j) => (j === 0 ? `U${i}` : c))) };
    const t = Date.now();
    const r = ok(runRentCheck({ ...big, mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY }));
    expect(r.rows).toBe(20_000);
    expect(Date.now() - t).toBeLessThan(5000);
    expect(runRentCheck({ headers: s.headers, rows: Array.from({ length: 20_001 }, () => s.rows[0]!), mapping, currency: 'GBP', dateOrder: 'DMY', today: TODAY })).toEqual({ problem: expect.stringMatching(/up to 20,000/) });
  });
});
