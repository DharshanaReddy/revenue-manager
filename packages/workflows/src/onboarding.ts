import { eq } from 'drizzle-orm';
import { type Currency, type KeptRow } from '@stowly/core';
import { s, withOrg, type RootDb } from '@stowly/db';
import type { LeaseRow, RateRow, UnitRow, UnitTypeRow } from '@stowly/connectors';
import { requireRole, WorkflowError, type Ctx } from './base.ts';
import { createOrganization, createSite, importData, updateSettings } from './setup.ts';

export interface NewBusiness { name: string; currency: Currency; locale: string; siteName: string; address: string; timeZone: string; jurisdiction: string; contact: string }

/**
 * Self-serve setup: the business and its first site, in shadow mode (nothing reaches tenants).
 * Notice periods and wording are confirmed later in Settings, before shadow mode can be left.
 */
export async function createBusiness(db: RootDb, ownerUserId: string, b: NewBusiness, now: Date): Promise<string> {
  const orgId = await createOrganization(db, { name: b.name.trim(), currency: b.currency, locale: b.locale, ownerUserId });
  await db.update(s.organization).set({ featureEnabled: true }).where(eq(s.organization.id, orgId));
  await withOrg(db, orgId, o => createSite({ o, actor: { kind: 'user', userId: ownerUserId }, now }, { externalId: 'site-1', name: b.siteName.trim(), address: b.address.trim(), timeZone: b.timeZone, jurisdiction: b.jurisdiction.trim(), contact: b.contact.trim() }));
  return orgId;
}

export interface RentCheckImport {
  rows: KeptRow[];
  /** Asked of the owner, because the rent check never reads billing days. */
  billing: 'first' | 'move_in' | 'unknown';
  /** Asked when the file has no payment column. 'unsure' leaves it unknown, so those tenants are skipped, not guessed. */
  arrears: 'from_file' | 'none' | 'unsure';
}

/**
 * Imports the rows a visitor chose to keep from the rent check into the first site.
 * No names or contact details exist in these rows; tenants get a placeholder name until a full upload.
 * A last-increase date is recorded with the previous rent left unknown, so the
 * "raised in the last 12 months" rule still applies without inventing the old rent.
 */
export async function importRentCheck(c: Ctx, x: RentCheckImport): Promise<{ units: number; leases: number }> {
  await requireRole(c, 'owner');
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.externalId, 'site-1'));
  if (!site) throw new WorkflowError('NOT_READY', 'Add your first site before importing');
  const rows = x.rows.filter(r => r.unit.trim()).slice(0, 20_000);
  if (!rows.length) throw new WorkflowError('INVALID', 'There are no units to import');
  const seen = new Set<string>();
  for (const r of rows) { if (seen.has(r.unit)) throw new WorkflowError('INVALID', `Unit ${r.unit} appears twice in the file`); seen.add(r.unit); }

  const streets = new Map<string, Map<number, number>>();
  for (const r of rows) if (r.street) { const m = streets.get(r.type) ?? new Map(); m.set(r.street, (m.get(r.street) ?? 0) + 1); streets.set(r.type, m); }
  // The most common street rate per size; ties go to the lower rate, the cautious choice.
  const streetOf = (t: string) => { const m = streets.get(t); return m ? [...m].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]![0] : null; };
  const types: UnitTypeRow[] = [...new Set(rows.map(r => r.type))].map(label => ({ siteId: 'site-1', label, streetRate: streetOf(label), area: null }));
  const units: UnitRow[] = rows.map(r => ({ siteId: 'site-1', unitId: r.unit, label: `Unit ${r.unit}`, unitType: r.type, status: r.vacant ? 'vacant' : 'occupied' }));
  const let_ = rows.filter(r => !r.vacant && r.rent);
  const leases: LeaseRow[] = let_.map(r => ({
    siteId: 'site-1', leaseId: `rc-${r.unit}`, unitId: r.unit, tenantId: `rc-${r.unit}`, tenantName: '(name not imported)', email: null, postalAddress: null,
    moveInDate: r.moveIn, moveOutDate: null, currentRent: r.rent, status: 'active',
    billingDay: x.billing === 'first' ? 1 : x.billing === 'move_in' && r.moveIn ? Number(r.moveIn.slice(8, 10)) : null,
    onPromo: false, promoEndDate: null, latePaymentLast6m: null,
    delinquent: x.arrears === 'from_file' ? r.delinquent : x.arrears === 'none' ? false : null,
  }));
  const history: RateRow[] = let_.filter(r => r.lastIncrease && r.lastIncrease <= c.now.toISOString().slice(0, 10))
    .map(r => ({ siteId: 'site-1', leaseId: `rc-${r.unit}`, oldRent: null, newRent: r.rent!, effectiveDate: r.lastIncrease! }));
  await importData(c, { types, units, leases, history, dataAsOf: c.now });
  await updateSettings(c, { enabled: true });
  return { units: units.length, leases: leases.length };
}
