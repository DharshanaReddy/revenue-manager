import { eq } from 'drizzle-orm';
import { addDays, areaOf, localDate, mixMetrics, mixSuggestions, type MixMetrics, type MixSuggestion, type MixType } from '@stowly/core';
import { ev, s } from '@stowly/db';
import { log, requireRole, type Ctx } from './base.ts';

export interface SiteMix { siteId: string; site: string; metrics: (MixMetrics & { streetRate: number | null; units: number })[]; suggestions: MixSuggestion[] }

/** Unit-mix advice from this organization's own stored data (D43). Read-only; suggestions only. */
export async function unitMix(c: Ctx): Promise<SiteMix[]> {
  await requireRole(c, 'viewer');
  const { tx } = c.o;
  const units = await tx.select().from(s.unit);
  const leases = (await tx.select().from(s.lease)).filter(l => l.status === 'active');
  const snaps = await tx.select().from(s.occupancySnapshot);
  const enquiries = (await tx.select().from(ev.inboundEvent).where(eq(ev.inboundEvent.type, 'sales.enquiry_volume'))).map(e => e.payload as { siteId?: string; unitType?: string; periodEnd: string; enquiries: number });
  const types = await tx.select().from(s.unitType);
  const out: SiteMix[] = [];
  for (const site of await tx.select().from(s.site)) {
    const today = localDate(c.now, site.timeZone);
    const monthEnds = [3, 2, 1].map(k => { const d = new Date(`${today.slice(0, 7)}-01T00:00:00Z`); d.setUTCMonth(d.getUTCMonth() - k + 1); d.setUTCDate(0); return d.toISOString().slice(0, 10); });
    const mix: MixType[] = types.filter(t => t.siteId === site.id).map(t => {
      const mine = units.filter(u => u.unitTypeId === t.id && u.status !== 'out_of_service');
      const ts = snaps.filter(x => x.unitTypeId === t.id);
      const bp = (x: { occupied: number; rentable: number } | undefined) => (x && x.rentable ? Math.floor((x.occupied * 10_000) / x.rentable) : null);
      // The last snapshot in each of the last three whole months.
      const monthly = monthEnds.map(end => bp(ts.filter(x => x.day <= end && x.day > addDays(end, -31)).sort((a, b) => (a.day < b.day ? 1 : -1))[0]));
      const six = ts.filter(x => x.day <= addDays(today, -150) && x.day >= addDays(today, -210)).sort((a, b) => (a.day < b.day ? 1 : -1))[0];
      const vacantDays = mine.filter(u => u.status === 'vacant' && u.statusSince).map(u => (Date.parse(today) - Date.parse(u.statusSince!)) / 86_400_000);
      const unitIds = new Set(mine.map(u => u.id));
      const full = new Set(ts.filter(x => bp(x)! >= 9500).map(x => x.day));
      const enq = enquiries.filter(e => e.unitType === t.label && (!e.siteId || e.siteId === site.externalId));
      return {
        unitTypeId: t.id, label: t.label, area: areaOf(t.label, t.area), streetRate: t.streetRate, units: mine.length, occupied: mine.filter(u => u.status === 'occupied').length,
        monthly, sixMonthsAgoBp: bp(six), avgDaysVacant: vacantDays.length ? Math.round(vacantDays.reduce((a, b) => a + b, 0) / vacantDays.length) : null,
        rentRoll: leases.filter(l => unitIds.has(l.unitId)).reduce((a, l) => a + (l.currentRent ?? 0), 0),
        unmetEnquiries: enq.length ? enq.filter(e => full.has(e.periodEnd)).reduce((a, e) => a + e.enquiries, 0) : null,
      };
    });
    out.push({ siteId: site.id, site: site.name, metrics: mix.map(m => ({ ...mixMetrics(m), streetRate: m.streetRate, units: m.units })), suggestions: mixSuggestions(mix) });
  }
  return out;
}

/** The owner said "interested". Recorded only: nothing is converted or changed. */
export async function noteMixInterest(c: Ctx, interested: boolean): Promise<void> {
  await requireRole(c, 'viewer');
  await log(c, interested ? 'unit_mix.interested' : 'unit_mix.not_now', 'organization', c.o.orgId);
}
