import { asc } from 'drizzle-orm';
import { DateTime } from 'luxon';
import type { Llm } from '@stowly/assistant';
import type { StorageConnector } from '@stowly/connectors';
import { enrichExplanations, queueCollections, queuePlanReady, queueStreetPlan, queueUnitMix, queueWeeklyReport, queueWin, scanAlerts } from '@stowly/conversation';
import { listOrgIds, s, withOrg, type RootDb } from '@stowly/db';
import { deliverDue, type EmailChannel, type SmsChannel, type WhatsAppChannel } from '@stowly/messaging';
import { deliverEvents } from '@stowly/events';
import type { Logger } from '@stowly/ops';
import { applyDue, applyStreetDue, calibrateOrg, emitWeeklyMetrics, expireOffers, expireOld, expireReminders, expireStreet, isWorkflowError, planReminders, recordOccupancy, sendDueReminders, recordOutcomes, sendDueNotices, sendDueOffers, startRun, startStreetPlan, type Ctx, type OfferLinks, type TenantMailer } from '@stowly/workflows';

export interface JobDeps {
  db: RootDb; now: () => Date; log: Logger; connector: StorageConnector;
  /** Null when no tenant email provider is set up: notices then wait, and nothing pretends they were sent. */
  mailer: TenantMailer | null;
  /** Explanations are rewritten by the LLM only when one is configured. */
  llm: Llm | null;
  whatsapp?: WhatsAppChannel; email?: EmailChannel; sms?: SmsChannel;
  /** Key material for webhook secrets (AUTH_SECRET). Without it, no webhooks are sent. */
  master?: string; fetch?: typeof fetch; resolve?: (host: string) => Promise<string[]>;
  /** Where tenants accept retention offers (D42). Without it, or without a mailer, no offers are sent. */
  offerLinks?: OfferLinks;
}
export interface TickResult { remindersSent: number; offersSent: number; streetSuggestions: number; streetApplied: number; webhooksDelivered: number; orgs: number; runs: number; expired: number; noticesSent: number; noticesFailed: number; applied: number; applyFailed: number; alerts: number; reports: number; delivered: number; errors: number }

/** The weekly plan is made from 06:00 on Monday and the weekly report from 08:00, in the business's own time zone. */
export const WEEKLY = { weekday: 1, planHour: 6, reportHour: 8 } as const;

async function localNow(db: RootDb, orgId: string, now: Date): Promise<DateTime> {
  const [site] = await withOrg(db, orgId, o => o.tx.select({ tz: s.site.timeZone }).from(s.site).orderBy(asc(s.site.externalId)).limit(1));
  return DateTime.fromJSDate(now, { zone: site?.tz ?? 'UTC' });
}
const sys = (o: Ctx['o'], now: Date): Ctx => ({ o, actor: { kind: 'system' }, now });

/**
 * One pass over every organization. Every step is idempotent, so running it often, twice, or after a crash
 * is safe. A failure in one organization or step is logged and does not stop the others.
 * Runs every few minutes (frequent work) and once a day with `daily` (outcomes, calibration, wins).
 */
export async function tick(d: JobDeps, opts: { daily?: boolean } = {}): Promise<TickResult> {
  const r: TickResult = { remindersSent: 0, offersSent: 0, streetSuggestions: 0, streetApplied: 0, webhooksDelivered: 0, orgs: 0, runs: 0, expired: 0, noticesSent: 0, noticesFailed: 0, applied: 0, applyFailed: 0, alerts: 0, reports: 0, delivered: 0, errors: 0 };
  const now = d.now();
  for (const orgId of await listOrgIds(d.db)) {
    r.orgs++;
    const log = d.log.child({ orgId });
    const step = async <T>(name: string, fn: () => Promise<T>): Promise<T | undefined> => {
      try { return await fn(); } catch (e) {
        // Switched off or paused is normal, not an error.
        if (isWorkflowError(e) && (e.code === 'NOT_READY' || e.code === 'PAUSED')) return undefined;
        r.errors++;
        log.error(e instanceof Error && e.name === 'InvariantError' ? 'engine.invariant' : name === 'run' ? 'run.failed' : 'job.failed', e, { step: name });
        return undefined;
      }
    };
    const local = await localNow(d.db, orgId, now);
    if (local.weekday === WEEKLY.weekday && local.hour >= WEEKLY.planHour) {
      const run = await step('run', () => withOrg(d.db, orgId, async o => {
        const x = await startRun(sys(o, now), 'schedule');
        if (x.created) await queuePlanReady(sys(o, now), x.runId);
        return x;
      }));
      if (run?.created) {
        r.runs++;
        log.event('run.created', { runId: run.runId });
        if (d.llm) await step('explain', () => enrichExplanations(d.db, orgId, run.runId, d.llm!, 500, log.asSink));
      }
    }
    // Street rates (D39): a weekly plan of suggestions, which wait for a person; approved ones are applied each tick.
    if (local.weekday === WEEKLY.weekday && local.hour >= WEEKLY.planHour) {
      const sp = await step('street', () => withOrg(d.db, orgId, async o => { const p = await startStreetPlan(sys(o, now), 'schedule'); if (p?.created) await queueStreetPlan(sys(o, now), p.period); return p; }));
      if (sp?.created) r.streetSuggestions += sp.created;
    }
    r.expired += (await step('expire', () => withOrg(d.db, orgId, async o => (await expireOld(sys(o, now))) + (await expireStreet(sys(o, now))) + (await expireOffers(sys(o, now))) + (await expireReminders(sys(o, now)))))) ?? 0;
    const sa = await step('street_apply', () => applyStreetDue(d.db, orgId, d.connector, now));
    if (sa) r.streetApplied += sa.applied;
    if (d.mailer) {
      const n = await step('notices', () => sendDueNotices(d.db, orgId, d.mailer!, now));
      if (n) { r.noticesSent += n.sent; r.noticesFailed += n.failed; if (n.failed) log.event('notice.failed', { count: n.failed }); }
    }
    // Retention offers (D42): only after notices, and only with somewhere for tenants to accept.
    if (d.mailer && d.offerLinks) {
      const o = await step('offers', () => sendDueOffers(d.db, orgId, d.mailer!, d.offerLinks!, now));
      if (o) r.offersSent += o.sent;
    }
    // Collections (D47-D49): suggestions are made whatever the mailer; approved ones go only with a mailer.
    await step('collections', () => withOrg(d.db, orgId, async o => { const p = await planReminders(sys(o, now)); if (p?.created) await queueCollections(sys(o, now), local.toISODate()!); return p; }));
    if (d.mailer) {
      const cr = await step('reminders', () => sendDueReminders(d.db, orgId, d.mailer!, now));
      if (cr) { r.remindersSent += cr.sent; if (cr.failed) log.event('reminder.failed', { count: cr.failed }); }
    }
    const a = await step('apply', () => applyDue(d.db, orgId, d.connector, now));
    if (a) { r.applied += a.applied; r.applyFailed += a.failed; if (a.failed) log.event('apply.failed', { count: a.failed }); }
    r.alerts += (await step('alerts', () => withOrg(d.db, orgId, o => scanAlerts(sys(o, now))))) ?? 0;
    if (local.weekday === WEEKLY.weekday && local.hour >= WEEKLY.reportHour)
      r.reports += (await step('report', () => withOrg(d.db, orgId, async o => { const n = await queueWeeklyReport(sys(o, now)); await emitWeeklyMetrics(sys(o, now)); return n; }))) ?? 0;
    // The monthly unit-mix idea, on the first Monday of the month from 08:00 (once per month by its key).
    if (local.weekday === WEEKLY.weekday && local.day <= 7 && local.hour >= WEEKLY.reportHour)
      await step('unit_mix', () => withOrg(d.db, orgId, o => queueUnitMix(sys(o, now), local.toFormat('yyyy-MM'))));
    if (opts.daily) {
      await step('outcomes', () => withOrg(d.db, orgId, async o => { await recordOutcomes(sys(o, now)); await calibrateOrg(sys(o, now)); await recordOccupancy(sys(o, now)); }));
      r.alerts += (await step('wins', () => withOrg(d.db, orgId, o => queueWin(sys(o, now))))) ?? 0;
    }
  }
  try {
    r.delivered = (await deliverDue({ db: d.db, now: d.now, whatsapp: d.whatsapp, email: d.email, sms: d.sms, log: d.log.asSink })).sent;
  } catch (e) { r.errors++; d.log.error('job.failed', e, { step: 'deliver' }); }
  if (d.master) {
    try { r.webhooksDelivered = (await deliverEvents({ db: d.db, now: d.now, master: d.master, fetch: d.fetch ?? fetch, resolve: d.resolve, log: d.log.asSink })).delivered; }
    catch (e) { r.errors++; d.log.error('job.failed', e, { step: 'webhooks' }); }
  }
  d.log.event('tick.done', { ...r, daily: !!opts.daily });
  return r;
}

/**
 * For running without a queue (local development, one process): a tick every `everyMs`, never two at once,
 * and the daily work on the first tick of each UTC day. Returns a stop function.
 */
export function startLocalScheduler(d: JobDeps, everyMs = 60_000): () => void {
  let busy = false, lastDaily = '', stopped = false;
  const go = async () => {
    if (busy || stopped) return;
    busy = true;
    try {
      const day = d.now().toISOString().slice(0, 10);
      await tick(d, { daily: day !== lastDaily });
      lastDaily = day;
    } catch (e) { d.log.error('job.failed', e, { step: 'tick' }); } finally { busy = false; }
  };
  const t = setInterval(() => void go(), everyMs);
  void go();
  return () => { stopped = true; clearInterval(t); };
}
