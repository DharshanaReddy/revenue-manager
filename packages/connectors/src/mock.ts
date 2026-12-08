import { addDays, addMonths, createRng } from '@stowly/core';
import type { LeaseRow, RateRow, SiteRow, StorageConnector, UnitRow, UnitTypeRow } from './types.ts';

/** Fictional data, same every time for a given date. */
const SITES = [
  { siteId: 'A', name: 'Millbrook Yard', occ: 0.93, units: 240 },
  { siteId: 'B', name: 'Harrow Lane', occ: 0.86, units: 200 },
  { siteId: 'C', name: 'Quayside', occ: 0.74, units: 160 },
];
const TYPES: [string, number, string][] = [['5×5', 4500, '25 sq ft'], ['5×10', 7500, '50 sq ft'], ['10×10', 12900, '100 sq ft'], ['10×20', 21000, '200 sq ft']];

export interface MockData { sites: SiteRow[]; types: UnitTypeRow[]; units: UnitRow[]; leases: LeaseRow[]; history: RateRow[] }
export function mockData(today: string, seed = 'demo'): MockData {
  const g = createRng(seed), out: MockData = { sites: [], types: [], units: [], leases: [], history: [] };
  const int = (lo: number, hi: number) => lo + Math.floor(g() * (hi - lo + 1));
  let lastTenant: string | null = null;
  for (const s of SITES) {
    out.sites.push({ siteId: s.siteId, name: s.name, address: '1 Example Road, Fernleigh, TX', timeZone: 'America/Chicago' });
    for (const [label, rate, area] of TYPES) out.types.push({ siteId: s.siteId, label, streetRate: rate, area });
    for (let i = 0; i < s.units; i++) {
      const [type, rate] = TYPES[i % 4]!, unitId = String(101 + i);
      const r = g(), status = r < 0.01 ? 'out_of_service' : g() < s.occ ? 'occupied' : 'vacant';
      out.units.push({ siteId: s.siteId, unitId, label: `Unit ${unitId} (${type})`, unitType: type, status });
      if (status !== 'occupied') continue;
      const tenure = int(1, 72), moveIn = addDays(addMonths(today, -tenure), -int(0, 27)), leaseId = `L-${s.siteId}-${unitId}`;
      const rent = Math.round((rate * (g() < 0.7 ? int(70, 94) : int(95, 108))) / 10000) * 100;
      const tenantId: string = lastTenant && g() < 0.05 ? lastTenant : `T-${s.siteId}-${unitId}`;
      lastTenant = tenantId;
      out.leases.push({
        siteId: s.siteId, leaseId, unitId, tenantId, tenantName: `Example Tenant ${tenantId}`,
        email: g() < 0.92 ? `${tenantId.toLowerCase()}@example.test` : null, postalAddress: '2 Sample Street, Fernleigh, TX',
        moveInDate: g() < 0.005 ? null : moveIn, moveOutDate: null, currentRent: rent, billingDay: g() < 0.6 ? 1 : int(1, 31), status: 'active',
        onPromo: tenure < 3 && g() < 0.5, promoEndDate: null, delinquent: g() < 0.04, latePaymentLast6m: g() < 0.1,
      });
      // Behind on payments: one month owed, past due for a few days to a few weeks (no extra random draws, so the rest of the data is unchanged).
      const l = out.leases.at(-1)!;
      if (l.delinquent) { l.balanceDue = rent; l.pastDueSince = addDays(today, -(2 + (Number(unitId) % 20))); }
      if (tenure > 14 && g() < 0.5) {
        const effectiveDate = addMonths(today, -int(3, tenure - 8));
        out.history.push({ siteId: s.siteId, leaseId, oldRent: Math.round(rent / 106) * 100, newRent: rent, effectiveDate });
      }
    }
  }
  return out;
}

/** `writable: false` behaves like CSV: approved changes become manual tasks. */
export class MockConnector implements StorageConnector {
  readonly writes = new Map<string, { leaseId: string; newRent: number; effectiveDate: string }>();
  readonly streetWrites = new Map<string, { siteId: string; unitType: string; newRate: number }>();
  failNextWrites = 0;
  readonly data: MockData;
  private writable: boolean;
  constructor(data: MockData, writable = true) { this.data = data; this.writable = writable; }
  async listSites() { return this.data.sites; }
  async listUnitTypes(siteId: string) { return this.data.types.filter(x => x.siteId === siteId); }
  async listUnits(siteId: string) { return this.data.units.filter(x => x.siteId === siteId); }
  async listLeases(siteId: string) { return this.data.leases.filter(x => x.siteId === siteId); }
  async getRateHistory(leaseId: string) { return this.data.history.filter(x => x.leaseId === leaseId); }
  capabilities() { return { canWriteTenantRent: this.writable, canWriteStreetRate: this.writable }; }
  async writeTenantRent(a: { leaseId: string; newRent: number; effectiveDate: string; idempotencyKey: string }) {
    if (!this.writable) throw new Error('This connector cannot write');
    if (this.failNextWrites > 0) { this.failNextWrites--; throw new Error('Simulated write failure'); }
    this.writes.set(a.idempotencyKey, { leaseId: a.leaseId, newRent: a.newRent, effectiveDate: a.effectiveDate });
  }  async writeStreetRate(a: { siteId: string; unitType: string; newRate: number; idempotencyKey: string }) {
    if (!this.writable) throw new Error('This connector cannot write');
    if (this.failNextWrites > 0) { this.failNextWrites--; throw new Error('Simulated write failure'); }
    this.streetWrites.set(a.idempotencyKey, { siteId: a.siteId, unitType: a.unitType, newRate: a.newRate });
  }
}
