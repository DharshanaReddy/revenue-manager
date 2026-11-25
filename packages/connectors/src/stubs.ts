import { NotConfiguredError, type StorageConnector } from './types.ts';
/** Placeholder for vendors whose APIs we do not have. See README.md. */
export class StubConnector implements StorageConnector {
  readonly vendor: string;
  constructor(vendor: string) { this.vendor = vendor; }
  private no(): Promise<never> { return Promise.reject(new NotConfiguredError(`${this.vendor} is not configured`)); }
  listSites() { return this.no(); }
  listUnitTypes() { return this.no(); }
  listUnits() { return this.no(); }
  listLeases() { return this.no(); }
  getRateHistory() { return this.no(); }
  capabilities() { return { canWriteTenantRent: false, canWriteStreetRate: false }; }
}
export const storable = () => new StubConnector('Storable/SiteLink');
export const storEdge = () => new StubConnector('storEDGE');
export const storeganise = () => new StubConnector('Storeganise');
