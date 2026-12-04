import { and, eq, gte, like } from 'drizzle-orm';
import { formatMoney, isoWeek, localDate, type Analysis } from '@stowly/core';
import { chat, s, type RecStatus } from '@stowly/db';
import { emit } from '@stowly/events';
import { requireRole, getOrg, type Ctx } from './base.ts';
import { loadSettings } from './setup.ts';
import { analyze } from './outcomes.ts';

const SCHEDULED: RecStatus[] = ['approved', 'edited', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'held'];
const WEEK_MS = 7 * 86_400_000;

export interface Bucket { count: number; monthly: number }
export interface WeeklyReport {
  period: string; from: Date; to: Date; mode: string; paused: boolean;
  /** Totals as they stand now. */
  applied: Bucket; scheduled: Bucket; pending: Bucket & { expiresAt: Date | null };
  /** Extra rent a month from applied increases whose tenant is still here, and that times 12. */
  earningMonthly: number; earningAnnual: number;
  /** What happened in the last 7 days. */
  week: { applied: number; invalidated: number; failed: number; reverted: number };
  lift: Analysis;
  /**
   * Like for like: for increases that were applied, what the forecast expected after move-outs
   * (each increase times its chance of the tenant staying) against what those tenants pay now.
   */
  forecastVsActual: { items: number; expected: number; actual: number } | null;
  nextSteps: string[];
}

/** Read-only and deterministic: every number comes from stored records. */
export async function weeklyReport(c: Ctx): Promise<WeeklyReport> {
  await requireRole(c, 'viewer');
  const { tx } = c.o;
  const org = await getOrg(c), st = await loadSettings(c);
  const recs = await tx.select().from(s.recommendation);
  const leases = new Map((await tx.select().from(s.lease)).map(l => [l.id, l]));
  const sum = (xs: typeof recs): Bucket => ({ count: xs.length, monthly: xs.reduce((a, r) => a + r.delta, 0) });
  const applied = recs.filter(r => r.status === 'applied');
  const stillHere = applied.filter(r => leases.get(r.leaseId)?.status === 'active');
  const [run] = await tx.select().from(s.run).where(eq(s.run.status, 'completed'));
  const pending = recs.filter(r => r.status === 'pending_approval' && r.runId === run?.id);
  const scheduled = recs.filter(r => SCHEDULED.includes(r.status));

  const from = new Date(c.now.getTime() - WEEK_MS);
  const events = await tx.select().from(s.auditEvent).where(and(like(s.auditEvent.action, 'recommendation.%'), gte(s.auditEvent.at, from)));
  const n = (...a: string[]) => new Set(events.filter(e => a.includes(e.action)).map(e => e.entityId)).size;
  const invalidated = events.filter(e => e.action === 'recommendation.invalidated' && (e.after as { reason?: string } | null)?.reason !== 'REPLACED_BY_NEW_PLAN');

  const earning = stillHere.reduce((a, r) => a + r.delta, 0);
  const forecastVsActual = applied.length ? {
    items: applied.length,
    expected: Math.round(applied.reduce((a, r) => a + r.delta * (1 - r.expectedMoveOutProb), 0)),
    actual: earning,
  } : null;

  const fmt = (m: number) => formatMoney(m, org.currency, org.locale);
  const next: string[] = [];
  if (org.paused) next.push('You are paused: reply RESUME when you want plans and notices to carry on.');
  if (st.org.mode === 'shadow') next.push("You're in shadow mode, so nothing reaches tenants. Switch modes in Settings when you're ready.");
  if (pending.length) next.push(`${pending.length} increase${pending.length === 1 ? '' : 's'} (+${fmt(sum(pending).monthly)}/month) ${pending.length === 1 ? 'waits' : 'wait'} for your approval${run ? ` until ${localDate(run.expiresAt, 'UTC')}` : ''}.`);
  const tasks = await tx.select().from(s.manualTask).where(eq(s.manualTask.status, 'open'));
  const rentTasks = tasks.filter(t => t.kind === 'apply_rent' || t.kind === 'restore_rent').length;
  if (rentTasks) next.push(`${rentTasks} rent change${rentTasks === 1 ? '' : 's'} to make by hand in your system.`);
  const mailTasks = tasks.filter(t => t.kind === 'mail_notice').length;
  if (mailTasks) next.push(`${mailTasks} notice letter${mailTasks === 1 ? '' : 's'} to post and confirm.`);
  for (const site of await tx.select().from(s.site)) {
    if (!site.dataAsOf || c.now.getTime() - site.dataAsOf.getTime() > st.forSite(site.id).stale_after_days * 86_400_000) next.push(`Upload fresh data for ${site.name}.`);
  }
  const failed = recs.filter(r => r.status === 'apply_failed').length;
  if (failed) next.push(`${failed} rent change${failed === 1 ? '' : 's'} failed in your system; see Tasks.`);
  if (!next.length) next.push('Nothing needs you this week.');

  return {
    period: isoWeek(localDate(c.now, 'UTC')), from, to: c.now, mode: st.org.mode, paused: org.paused,
    applied: sum(applied), scheduled: sum(scheduled), pending: { ...sum(pending), expiresAt: pending.length ? run!.expiresAt : null },
    earningMonthly: earning, earningAnnual: earning * 12,
    week: { applied: n('recommendation.applied'), invalidated: new Set(invalidated.map(e => e.entityId)).size, failed: n('recommendation.apply_failed', 'recommendation.notice_failed'), reverted: n('recommendation.reverted') },
    lift: await analyze(c, 90), forecastVsActual, nextSteps: next,
  };
}

export interface Health { applyFailed: number; noticeFailed: number; staleSites: number; waitingForApproval: number; openTasks: number; messagesFailed: number }
/** Counts for monitoring and alerts. IDs and numbers only. */
export async function health(c: Ctx): Promise<Health> {
  const { tx } = c.o;
  const st = await loadSettings(c);
  const recs = await tx.select({ status: s.recommendation.status }).from(s.recommendation);
  const notices = await tx.select({ status: s.notice.status }).from(s.notice);
  const sites = await tx.select().from(s.site);
  const failedMsgs = await tx.select({ id: chat.proactiveMessage.id }).from(chat.proactiveMessage).where(eq(chat.proactiveMessage.status, 'failed'));
  return {
    applyFailed: recs.filter(r => r.status === 'apply_failed').length,
    noticeFailed: notices.filter(n => n.status === 'failed' || n.status === 'bounced').length,
    staleSites: sites.filter(x => !x.dataAsOf || c.now.getTime() - x.dataAsOf.getTime() > st.forSite(x.id).stale_after_days * 86_400_000).length,
    waitingForApproval: recs.filter(r => r.status === 'pending_approval').length,
    openTasks: (await tx.select({ id: s.manualTask.id }).from(s.manualTask).where(eq(s.manualTask.status, 'open'))).length,
    messagesFailed: failedMsgs.length,
  };
}

/** The weekly hand-off: headline numbers as an event, once per week. */
export async function emitWeeklyMetrics(c: Ctx): Promise<boolean> {
  const r = await weeklyReport(c), org = await getOrg(c);
  const id = await emit(c.o, 'revenue.weekly_metrics', {
    period: r.period, currency: org.currency, earningMonthly: r.earningMonthly, applied: r.applied.count, scheduled: r.scheduled.count, waiting: r.pending.count,
    liftStatus: r.lift.status, liftMonthly: r.lift.status === 'conclusive' ? Math.round(r.lift.totalLiftMonthly!) : null,
  }, { now: c.now, dedupeKey: `weekly:${r.period}` });
  return id !== null;
}
