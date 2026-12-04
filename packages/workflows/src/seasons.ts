import { effectiveDate, highMonths, localDate, seasonalAdjust, seasonalProfile, type Adjusted, type SeasonalProfile } from '@stowly/core';
import { s, type OrgDb } from '@stowly/db';
import type { Ctx } from './base.ts';
import { loadSettings } from './setup.ts';
import type { LoadedLease } from './runs.ts';

export interface SiteSeason { siteId: string; name: string; profile: SeasonalProfile; high: Set<number>; blackout: number[]; threshold: number; minMonths: number; maxDelayDays: number; noticeDays: number | null }

const cache = new WeakMap<OrgDb, Promise<Map<string, SiteSeason>>>();
/** Each site's move-out profile from its own leases (never another organization's), cached per transaction. */
export function siteSeasons(c: Ctx): Promise<Map<string, SiteSeason>> {
  let p = cache.get(c.o);
  if (!p) { p = load(c); cache.set(c.o, p); }
  return p;
}
async function load(c: Ctx): Promise<Map<string, SiteSeason>> {
  const st = await loadSettings(c);
  const leases = await c.o.tx.select({ siteId: s.lease.siteId, moveIn: s.lease.moveInDate, moveOut: s.lease.moveOutDate }).from(s.lease);
  const out = new Map<string, SiteSeason>();
  for (const site of await c.o.tx.select().from(s.site)) {
    const x = st.forSite(site.id);
    const asOf = localDate(site.dataAsOf ?? c.now, site.timeZone);
    const profile = seasonalProfile(leases.filter(l => l.siteId === site.id), asOf, x.seasonal_min_history_months);
    const high = x.avoid_high_move_out_months ? highMonths(profile, x.seasonal_threshold, x.blackout_months) : new Set(x.blackout_months);
    out.set(site.id, { siteId: site.id, name: site.name, profile, high, blackout: x.blackout_months, threshold: x.seasonal_threshold, minMonths: x.seasonal_min_history_months, maxDelayDays: x.seasonal_max_delay_days, noticeDays: site.noticeDays });
  }
  return out;
}

/**
 * The effective date for a notice given on `noticeDate`, moved past high move-out months if it can be
 * within the allowed delay. Null when it can't be worked out yet (no confirmed notice period or billing day).
 */
export function seasonalDate(ss: SiteSeason, l: LoadedLease, noticeDate: string): Adjusted | null {
  if (!ss.noticeDays || !l.input.billingDay) return null;
  const base = effectiveDate({ noticeDate, noticeDays: ss.noticeDays, billingDay: l.input.billingDay, align: l.settings.align_to_billing_date });
  return seasonalAdjust(base, l.input.billingDay, l.settings.align_to_billing_date, ss.high, ss.maxDelayDays);
}
export const factorFor = (ss: SiteSeason, date: string) => ss.profile.factors[Number(date.slice(5, 7)) - 1] ?? 1;
