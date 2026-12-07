import { and, asc, desc, eq, inArray, lte } from 'drizzle-orm';
import { checkReminderDays, COLLECTIONS_CONFIG, COLLECTIONS_VERSION, daysFrom, formatMoney, localDate, reminderMark, renderReminder, type Settings } from '@stowly/core';
import { lockOrg, s, withOrg, type ReminderStatus, type RootDb } from '@stowly/db';
import { actorId, getOrg, log, requireRole, WorkflowError, type Actor, type Ctx } from './base.ts';
import { backoff, MAX_ATTEMPTS, type TenantMailer } from './notices.ts';
import { loadSettings, updateSettings } from './setup.ts';

/**
 * Collections, the second AI employee (D47-D49). Polite payment reminders by email, only after a person approves
 * them, re-checked against fresh data right before sending. It never adds fees, locks a unit, or mentions lien or
 * auction steps, and it never writes to the operator's system.
 */
const SYSTEM: Actor = { kind: 'system' };
type Lease = typeof s.lease.$inferSelect;
type Site = typeof s.site.$inferSelect;
type Tenant = typeof s.tenant.$inferSelect;

export type ReminderHold = 'STALE_DATA' | 'NO_EMAIL' | 'EXCLUDED' | 'NO_WORDING' | 'NOT_DUE_YET' | 'DONE_FOR_NOW';
export const HOLD_TEXT: Record<ReminderHold, string> = {
  STALE_DATA: 'this site’s data is over 2 days old, so they may have paid since',
  NO_EMAIL: 'no email address',
  EXCLUDED: 'you excluded this tenant, unit or site',
  NO_WORDING: 'no reminder wording saved for this site’s region',
  NOT_DUE_YET: 'not yet at your first reminder day',
  DONE_FOR_NOW: 'a reminder was already made for this day',
};
/** Why a reminder that was waiting or approved didn't go out. */
export const CANCEL_TEXT: Record<string, string> = {
  PAID_OR_CHANGED: 'the balance was paid or changed', ...HOLD_TEXT, PAUSED: 'everything is paused', OFF: 'collections was switched off',
};

/** Owner only. Switching on needs the reminder days and saved wording for every site's region (D49). */
export async function setCollectionsSettings(c: Ctx, a: { enabled: boolean; days: number[] | null }): Promise<Settings> {
  await requireRole(c, 'owner');
  if (a.days !== null) { const bad = checkReminderDays(a.days); if (bad) throw new WorkflowError('INVALID', bad); }
  if (a.enabled) {
    if (!a.days) throw new WorkflowError('INVALID', 'Choose the days for reminders before switching on');
    const missing = await missingWording(c);
    if (missing.length) throw new WorkflowError('INVALID', `Save the reminder wording for ${missing.join(', ')} first`);
  }
  const before = (await loadSettings(c)).org;
  const out = await updateSettings(c, { collections_enabled: a.enabled, collections_days: a.days });
  if (!a.enabled && before.collections_enabled) await cancelOpen(c, 'OFF');
  await log(c, 'collections.settings', 'organization', c.o.orgId, { enabled: before.collections_enabled, days: before.collections_days }, a);
  return out;
}
/** Regions (jurisdictions) of this organization's sites with no saved reminder wording. */
export async function missingWording(c: Ctx): Promise<string[]> {
  const sites = await c.o.tx.select().from(s.site);
  const have = new Set((await c.o.tx.select().from(s.noticeTemplate).where(eq(s.noticeTemplate.kind, 'reminder'))).map(t => t.jurisdiction));
  return [...new Set(sites.map(x => x.jurisdiction))].filter(j => !have.has(j)).sort();
}
async function wordingFor(c: Ctx, jurisdiction: string) {
  const [t] = await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, jurisdiction), eq(s.noticeTemplate.kind, 'reminder'))).orderBy(desc(s.noticeTemplate.version)).limit(1);
  return t ?? null;
}

const isFresh = (site: Site, now: Date) => !!site.dataAsOf && now.getTime() - site.dataAsOf.getTime() <= COLLECTIONS_CONFIG.freshDataMs;
const owes = (l: Lease): l is Lease & { balanceDue: number; pastDueSince: string } => l.status === 'active' && l.balanceDue !== null && l.balanceDue > 0 && l.pastDueSince !== null;

/** Checks shared by planning and sending. Null means a reminder may go. */
async function hold(c: Ctx, l: Lease, site: Site, tenant: Tenant, st: Settings): Promise<ReminderHold | null> {
  if (!isFresh(site, c.now)) return 'STALE_DATA';
  if (!tenant.email || tenant.erasedAt) return 'NO_EMAIL';
  if (st.excluded_site_ids.includes(l.siteId) || st.excluded_unit_ids.includes(l.unitId) || st.excluded_tenant_ids.includes(l.tenantId)) return 'EXCLUDED';
  if (!(await wordingFor(c, site.jurisdiction))) return 'NO_WORDING';
  return null;
}

export interface Behind { lease: Lease & { balanceDue: number; pastDueSince: string }; unit: string; site: Site; daysLate: number; mark: number | null; hold: ReminderHold | null }
/** Everyone behind on payments, from the operator's own data, with whether a reminder is due and why not. Unit numbers only. */
export async function whoIsBehind(c: Ctx): Promise<Behind[]> {
  const st = await loadSettings(c), days = st.org.collections_days ?? [];
  const leases = (await c.o.tx.select().from(s.lease)).filter(owes);
  if (!leases.length) return [];
  const sites = new Map((await c.o.tx.select().from(s.site)).map(x => [x.id, x]));
  const units = new Map((await c.o.tx.select().from(s.unit)).map(u => [u.id, u.externalId]));
  const tenants = new Map((await c.o.tx.select().from(s.tenant)).map(t => [t.id, t]));
  const taken = await c.o.tx.select({ leaseId: s.paymentReminder.leaseId, since: s.paymentReminder.pastDueSince, mark: s.paymentReminder.dayMark }).from(s.paymentReminder).where(inArray(s.paymentReminder.leaseId, leases.map(l => l.id)));
  const out: Behind[] = [];
  for (const l of leases) {
    const site = sites.get(l.siteId)!, today = localDate(c.now, site.timeZone);
    const sent = taken.filter(t => t.leaseId === l.id && t.since === l.pastDueSince).map(t => t.mark);
    const mark = days.length ? reminderMark({ today, pastDueSince: l.pastDueSince, days, sent }) : null;
    const h = await hold(c, l, site, tenants.get(l.tenantId)!, st.forSite(l.siteId));
    out.push({ lease: l, unit: units.get(l.unitId) ?? '?', site, daysLate: Math.max(0, daysFrom(l.pastDueSince, today)), mark, hold: h ?? (mark === null ? (sent.length ? 'DONE_FOR_NOW' : 'NOT_DUE_YET') : null) });
  }
  return out.sort((a, b) => b.daysLate - a.daysLate || a.unit.localeCompare(b.unit, 'en', { numeric: true }));
}

async function cancelOpen(c: Ctx, reason: string, ids?: string[]): Promise<number> {
  const open: ReminderStatus[] = ['draft', 'pending_approval', 'approved'];
  const rows = await c.o.tx.update(s.paymentReminder).set({ status: 'cancelled', statusReason: reason })
    .where(and(inArray(s.paymentReminder.status, open), ids ? inArray(s.paymentReminder.id, ids) : undefined)).returning({ id: s.paymentReminder.id });
  for (const r of rows) await log(c, 'reminder.cancelled', 'payment_reminder', r.id, undefined, { reason });
  return rows.length;
}

/**
 * Daily (and safe to run any time): drops reminders whose balance was paid or changed, then suggests the ones due
 * today. In shadow mode they are drafts that can't be sent.
 */
export async function planReminders(c: Ctx): Promise<{ created: number; cancelled: number } | null> {
  await lockOrg(c.o, 'collections');
  const org = await getOrg(c), st = await loadSettings(c);
  if (!org.featureEnabled || !st.org.collections_enabled || org.paused) return null;
  const { tx, orgId } = c.o;
  const open = await tx.select({ r: s.paymentReminder, l: s.lease }).from(s.paymentReminder).innerJoin(s.lease, eq(s.lease.id, s.paymentReminder.leaseId))
    .where(inArray(s.paymentReminder.status, ['draft', 'pending_approval', 'approved']));
  const changed = open.filter(({ r, l }) => !owes(l) || l.pastDueSince !== r.pastDueSince).map(x => x.r.id);
  const cancelled = changed.length ? await cancelOpen(c, 'PAID_OR_CHANGED', changed) : 0;
  let created = 0;
  for (const b of await whoIsBehind(c)) {
    if (b.hold || b.mark === null) continue;
    const r = await tx.insert(s.paymentReminder).values({
      orgId, leaseId: b.lease.id, tenantId: b.lease.tenantId, siteId: b.lease.siteId, pastDueSince: b.lease.pastDueSince, dayMark: b.mark, balanceDue: b.lease.balanceDue,
      status: st.org.mode === 'shadow' ? 'draft' : 'pending_approval', version: COLLECTIONS_VERSION, createdAt: c.now,
    }).onConflictDoNothing().returning({ id: s.paymentReminder.id });
    created += r.length;
  }
  if (created || cancelled) await log(c, 'collections.plan', 'organization', orgId, undefined, { created, cancelled });
  return { created, cancelled };
}

export async function decideReminders(c: Ctx, ids: string[], approve: boolean): Promise<number> {
  await requireRole(c, 'manager');
  if (!ids.length) return 0;
  if (approve && (await getOrg(c)).paused) throw new WorkflowError('PAUSED', 'Everything is paused');
  const rows = await c.o.tx.update(s.paymentReminder).set({ status: approve ? 'approved' : 'rejected', decidedBy: actorId(c.actor), decidedAt: c.now })
    .where(and(inArray(s.paymentReminder.id, ids), eq(s.paymentReminder.status, 'pending_approval'))).returning({ id: s.paymentReminder.id });
  for (const r of rows) await log(c, approve ? 'reminder.approved' : 'reminder.rejected', 'payment_reminder', r.id);
  return rows.length;
}

/** Waiting longer than 3 days: balances move, so the owner decides on today's figures instead. */
export const expireReminders = (c: Ctx) => c.o.tx.update(s.paymentReminder).set({ status: 'expired' })
  .where(and(eq(s.paymentReminder.status, 'pending_approval'), lte(s.paymentReminder.createdAt, new Date(c.now.getTime() - COLLECTIONS_CONFIG.approvalDays * 86_400_000)))).returning().then(r => r.length);

const longDate = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/**
 * Re-checks each approved reminder in a group (one tenant, one set of wording) against the data as it is now,
 * cancelling any that changed, and builds one email for the rest. Several late units mean one email, not several.
 */
async function claimGroup(c: Ctx, ids: string[]) {
  await lockOrg(c.o, 'collections');
  const org = await getOrg(c), st = await loadSettings(c);
  if (org.paused) return null; // waits; resumes when unpaused
  const rows = (await c.o.tx.select().from(s.paymentReminder).where(and(inArray(s.paymentReminder.id, ids), eq(s.paymentReminder.status, 'approved'))))
    .filter(r => !r.nextAttemptAt || r.nextAttemptAt <= c.now).sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id));
  if (!rows.length) return null;
  if (!st.org.collections_enabled) { await cancelOpen(c, 'OFF', rows.map(r => r.id)); return null; }
  const ok: { r: typeof rows[number]; l: Lease & { balanceDue: number; pastDueSince: string }; site: Site; tenant: Tenant; unit: string }[] = [];
  for (const r of rows) {
    const [l] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, r.leaseId));
    if (!l || !owes(l) || l.pastDueSince !== r.pastDueSince) { await cancelOpen(c, 'PAID_OR_CHANGED', [r.id]); continue; }
    const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, r.siteId));
    const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, r.tenantId));
    const h = await hold(c, l, site!, tenant!, st.forSite(r.siteId));
    if (h) { await cancelOpen(c, h, [r.id]); continue; }
    const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, l.unitId));
    ok.push({ r, l, site: site!, tenant: tenant!, unit: `${unit!.label}, ${site!.name}` });
  }
  if (!ok.length) return null;
  // The key stays on the oldest reminder; the email lists units in number order.
  const key = ok[0]!.r.id;
  ok.sort((a, b) => a.unit.localeCompare(b.unit, 'en', { numeric: true }));
  const t = (await wordingFor(c, ok[0]!.site.jurisdiction))!;
  // Today's balances, not the ones when suggested: they may have gone down.
  const body = renderReminder(t, {
    items: ok.map(x => ({ amount: formatMoney(x.l.balanceDue, org.currency, org.locale), since: longDate(x.l.pastDueSince, org.locale), unit: x.unit })),
    contact: [...new Set(ok.map(x => `${x.site.name}: ${x.site.contact}`))].join('; '),
  });
  for (const x of ok) {
    const attempts = x.r.attempts + 1;
    await c.o.tx.update(s.paymentReminder).set({ attempts, nextAttemptAt: backoff(c.now, attempts), templateId: t.id, subject: t.subject, body, balanceDue: x.l.balanceDue }).where(eq(s.paymentReminder.id, x.r.id));
  }
  // Keyed on the group's first reminder: a retry after a send whose result we missed is not sent twice.
  return { ids: ok.map(x => x.r.id), mail: { to: ok[0]!.tenant.email!, subject: t.subject, body, idempotencyKey: `reminder:${key}` } };
}

/** The worker's step: plan, expire, then send what was approved, one email per tenant. Sending happens outside any transaction. */
export async function sendDueReminders(db: RootDb, orgId: string, mailer: TenantMailer, now: Date): Promise<{ created: number; sent: number; failed: number }> {
  const scoped = <T>(fn: (c: Ctx) => Promise<T>) => withOrg(db, orgId, o => fn({ o, actor: SYSTEM, now }));
  const planned = await scoped(planReminders);
  await scoped(expireReminders);
  const groups = await scoped(async c => {
    const rows = await c.o.tx.select({ r: s.paymentReminder, j: s.site.jurisdiction }).from(s.paymentReminder).innerJoin(s.site, eq(s.site.id, s.paymentReminder.siteId))
      .where(eq(s.paymentReminder.status, 'approved')).orderBy(asc(s.paymentReminder.createdAt), asc(s.paymentReminder.id));
    const by = new Map<string, string[]>();
    for (const { r, j } of rows) if (!r.nextAttemptAt || r.nextAttemptAt <= now) { const k = JSON.stringify([r.tenantId, j]); by.set(k, [...(by.get(k) ?? []), r.id]); }
    return [...by.values()];
  });
  const out = { created: planned?.created ?? 0, sent: 0, failed: 0 };
  for (const ids of groups) {
    const claim = await scoped(c => claimGroup(c, ids));
    if (!claim) continue;
    let providerId: string | null = null, error = '';
    try { providerId = (await mailer.send(claim.mail)).providerId; } catch (e) { error = e instanceof Error ? e.name : 'Error'; }
    await scoped(async c => {
      for (const id of claim.ids) {
        const [r] = await c.o.tx.select().from(s.paymentReminder).where(eq(s.paymentReminder.id, id));
        if (providerId) { await c.o.tx.update(s.paymentReminder).set({ status: 'sent', providerId, sentAt: c.now, lastError: null }).where(eq(s.paymentReminder.id, id)); await log(c, 'reminder.sent', 'payment_reminder', id); }
        else if (r!.attempts >= MAX_ATTEMPTS) { await c.o.tx.update(s.paymentReminder).set({ status: 'failed', lastError: error }).where(eq(s.paymentReminder.id, id)); await log(c, 'alert.reminder_failed', 'payment_reminder', id, undefined, { error }); }
        else await c.o.tx.update(s.paymentReminder).set({ lastError: error }).where(eq(s.paymentReminder.id, id));
      }
    });
    if (providerId) out.sent += claim.ids.length; else out.failed += claim.ids.length;
  }
  return out;
}

/** For the Collections page and the owner's chat: reminders by status, newest first. Unit numbers only. */
export async function listReminders(c: Ctx, statuses?: ReminderStatus[]) {
  await requireRole(c, 'viewer');
  return c.o.tx.select({ r: s.paymentReminder, unit: s.unit.externalId, site: s.site.name }).from(s.paymentReminder)
    .innerJoin(s.lease, eq(s.lease.id, s.paymentReminder.leaseId)).innerJoin(s.unit, eq(s.unit.id, s.lease.unitId)).innerJoin(s.site, eq(s.site.id, s.paymentReminder.siteId))
    .where(statuses ? inArray(s.paymentReminder.status, statuses) : undefined).orderBy(desc(s.paymentReminder.createdAt)).limit(200);
}
