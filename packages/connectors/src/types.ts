/** Normalized records, keyed by the operator's own IDs. null means "not supplied" and is never estimated. */
export interface SiteRow { siteId: string; name: string; address: string; timeZone: string }
export interface UnitTypeRow { siteId: string; label: string; streetRate: number | null; area: string | null }
export interface UnitRow { siteId: string; unitId: string; label: string; unitType: string; status: 'occupied' | 'vacant' | 'out_of_service' }
export interface LeaseRow {
  siteId: string; leaseId: string; unitId: string; tenantId: string; tenantName: string; email: string | null; postalAddress: string | null;
  moveInDate: string | null; moveOutDate: string | null; currentRent: number | null; billingDay: number | null; status: 'active' | 'ended';
  onPromo: boolean; promoEndDate: string | null; delinquent: boolean | null; latePaymentLast6m: boolean | null;
  /** Amount owed now and the date it became past due (D48). Missing or null: not supplied, and no reminders. */
  balanceDue?: number | null; pastDueSince?: string | null;
}
/** oldRent null: the date of an increase is known but the previous rent is not (it is never estimated). */
export interface RateRow { siteId: string; leaseId: string; oldRent: number | null; newRent: number; effectiveDate: string }
export interface Capabilities { canWriteTenantRent: boolean; canWriteStreetRate: boolean }

export interface StorageConnector {
  listSites(): Promise<SiteRow[]>;
  listUnitTypes(siteId: string): Promise<UnitTypeRow[]>;
  listUnits(siteId: string): Promise<UnitRow[]>;
  listLeases(siteId: string): Promise<LeaseRow[]>;
  getRateHistory(leaseId: string): Promise<RateRow[]>;
  capabilities(): Capabilities;
  /** Must be idempotent for a given idempotencyKey. */
  writeTenantRent?(a: { leaseId: string; newRent: number; effectiveDate: string; idempotencyKey: string }): Promise<void>;
  writeStreetRate?(a: { siteId: string; unitType: string; newRate: number; idempotencyKey: string }): Promise<void>;
}
export class NotConfiguredError extends Error { override name = 'NotConfiguredError'; }
