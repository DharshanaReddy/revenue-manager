import { describe, expect, it } from 'vitest';
import { mockData, parseLeases, parseRateHistory, parseUnits, StubConnector, toCsv, NotConfiguredError } from '../src/index.ts';

const U = 'site_id,unit_id,unit_label,unit_type,status,street_rate,area\n';
const H = 'site_id,lease_id,unit_id,tenant_id,tenant_name,email,postal_address,move_in_date,move_out_date,current_rent,billing_day,status,on_promo,promo_end_date,delinquent,late_payment_last_6m\n';

describe('CSV', () => {
  it('reads units, BOM and quoted amounts', () => {
    const r = parseUnits('﻿' + U + 'A,214,Unit 214,10x10,occupied,"£1,129.00",\nA,215,Unit 215,10x10,vacant,,\n', 'GBP');
    expect(r.errors).toEqual([]);
    expect(r.data.types).toEqual([{ siteId: 'A', label: '10x10', streetRate: 112900, area: null }]);
  });
  it('reports conflicts, duplicates and bad values with row numbers', () => {
    const r = parseUnits(U + 'A,1,U1,5x5,occupied,10,\nA,1,U1,5x5,full,11,\n', 'GBP');
    expect(r.errors.map(e => [e.row, e.column])).toEqual([[3, 'unit_id'], [3, 'status'], [3, 'street_rate']]);
  });
  it('blank values stay null and are not estimated', () => {
    const r = parseLeases(H + 'A,L1,214,T1,Pat,,,,,,,active,,,,\n', 'GBP');
    expect(r.errors).toEqual([]);
    expect(r.data[0]).toMatchObject({ currentRent: null, moveInDate: null, billingDay: null, delinquent: null, latePaymentLast6m: null, onPromo: false });
  });
  it('rejects malformed leases', () => {
    const r = parseLeases(H + 'A,L1,214,T1,Pat,nope,,03/04/2025,,12.345,32,ended,maybe,,,\n', 'GBP');
    expect(r.errors.map(e => e.column).sort()).toEqual(['billing_day', 'current_rent', 'email', 'move_in_date', 'move_out_date', 'on_promo']);
  });
  it('rejects missing columns and empty files', () => {
    expect(parseRateHistory('site_id\nA\n', 'GBP').errors[0]!.message).toMatch(/Missing column/);
    expect(parseUnits(U, 'GBP').errors[0]!.message).toMatch(/no rows/);
  });
  it('rejects the wrong currency precision', () => expect(parseRateHistory('site_id,lease_id,old_rent,new_rent,effective_date\nA,L,10.50,11,2025-01-01\n', 'JPY').errors).toHaveLength(1));
  it('exports neutralize formulas', () => expect(toCsv([{ a: '=HYPERLINK("x")' }])).toContain("'=HYPERLINK"));
});
describe('mock and stubs', () => {
  it('is about 600 units at 3 sites and repeatable', () => {
    const d = mockData('2026-06-15');
    expect(d.units).toHaveLength(600);
    expect(d.sites).toHaveLength(3);
    expect(d).toEqual(mockData('2026-06-15'));
  });
  it('stubs refuse rather than pretend', async () => expect(new StubConnector('Example').listSites()).rejects.toThrow(NotConfiguredError));
});
