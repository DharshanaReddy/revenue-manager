import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import { formatMoney, localDate } from '@stowly/core';
import { chat, s } from '@stowly/db';
import { analyze, getOrg, loadSettings, type Ctx } from '@stowly/workflows';
import { BUTTON } from './actions.ts';
import { plural } from './plan.ts';
import type { Part } from './parts.ts';

/**
 * Messages the product starts. Each is queued once per approver (the dedupe key makes queueing idempotent),
 * then the worker sends it, respecting quiet hours and the one-a-day limit for non-urgent messages.
 */
export interface Draft { kind: chat.ProactiveKind; key: string; urgent?: boolean; parts: Part[]; templateParams: string[]; refId?: string; dueAt?: Date }

export async function queueForApprovers(c: Ctx, m: Draft): Promise<number> {
  const people = await c.o.tx.select().from(s.membership).where(inArray(s.membership.role, ['owner', 'manager']));
  let n = 0;
  for (const p of people) {
    const r = await c.o.tx.insert(chat.proactiveMessage).values({ orgId: c.o.orgId, userId: p.userId, kind: m.kind, urgent: m.urgent ?? false, parts: m.parts, templateParams: m.templateParams, refId: m.refId ?? null, dedupeKey: `${m.key}:${p.userId}`, dueAt: m.dueAt ?? c.now, createdAt: c.now })
      .onConflictDoNothing().returning();
    n += r.length;
  }
  return n;
}

const money = async (c: Ctx) => { const o = await getOrg(c); return (n: number) => formatMoney(n, o.currency, o.locale); };
const planButtons = [{ label: 'Approve all', payload: BUTTON.approveAll }, { label: 'Review', payload: BUTTON.review }, { label: 'Not now', payload: BUTTON.notNow }];

/** "New plan ready", built by code from the stored run, plus a reminder at the halfway point before it expires. */
export async function planMessage(c: Ctx, runId: string): Promise<Draft | null> {
  const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.id, runId));
  if (!run || run.status !== 'completed') return null;
  const recs = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.runId, runId), inArray(s.recommendation.status, ['pending_approval', 'draft'])));
  const m = await money(c), f = run.forecast, cap = (await loadSettings(c)).org.max_increase_pct;
  const tenants = new Set(recs.map(r => r.tenantId)).size, sites = new Set(recs.map(r => r.siteId)).size, held = run.counts.controls ?? 0;
  const shadow = run.mode === 'shadow';
  if (!recs.length) return null;
  const head = `I've found ${plural(tenants, 'tenant')} paying below market across ${plural(sites, 'site')}. Raising them within your ${cap}% limit adds about ${m(f.extraMonthly.expected)}/month (likely range ${m(f.extraMonthly.p10)}–${m(f.extraMonthly.p90)}), with ~${f.moveOuts.expected} expected move-out${f.moveOuts.expected === 1 ? '' : 's'}.`;
  const parts: Part[] = [
    ...(shadow ? [{ type: 'label' as const, text: 'Shadow mode – nothing sent to tenants' }] : []),
    { type: 'text', text: shadow ? `${head} This is what I would do; nothing will be sent while you're in shadow mode.` : `${head} Want the details, or approve all?` },
    { type: 'card', title: `${plural(recs.length, 'increase')}, ${shadow ? 'for review only' : 'ready when you are'}`, lines: [`+${m(f.extraMonthly.expected)}/month expected`, `~${plural(f.moveOuts.expected, 'likely move-out')}`, ...(held ? [`${held} held back to measure results`] : [])], buttons: shadow ? [{ label: 'Review', payload: BUTTON.review }] : planButtons, state: 'open' },
    { type: 'link', label: 'Open the plan', path: '/inbox' },
  ];
  return { kind: 'plan_ready', key: `plan:${runId}`, refId: runId, parts, templateParams: [String(tenants), String(sites), m(f.extraMonthly.expected), m(f.extraMonthly.p10), m(f.extraMonthly.p90), String(f.moveOuts.expected)] };
}

export async function queuePlanReady(c: Ctx, runId: string): Promise<number> {
  const msg = await planMessage(c, runId);
  if (!msg) return 0;
  const n = await queueForApprovers(c, msg);
  const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.id, runId));
  if (run!.mode !== 'shadow') {
    const half = new Date(run!.createdAt.getTime() + (run!.expiresAt.getTime() - run!.createdAt.getTime()) / 2);
    await queueForApprovers(c, { kind: 'reminder', key: `reminder:${runId}`, refId: runId, dueAt: half, parts: [], templateParams: [] });
  }
  return n;
}

/** Re-reads queued messages at send time, so nothing stale goes out. Returns null to cancel. */
export async function refresh(c: Ctx, row: typeof chat.proactiveMessage.$inferSelect): Promise<{ parts: Part[]; templateParams: string[] } | null> {
  if (row.kind === 'plan_ready') { const m = await planMessage(c, row.refId!); return m && { parts: m.parts, templateParams: m.templateParams }; }
  if (row.kind === 'reminder') {
    const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.id, row.refId!));
    if (!run || run.status !== 'completed') return null;
    const waiting = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.runId, run.id), eq(s.recommendation.status, 'pending_approval')));
    if (!waiting.length) return null;
    const org = await getOrg(c), m = await money(c);
    const by = new Intl.DateTimeFormat(org.locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(run.expiresAt);
    const total = waiting.reduce((a, r) => a + r.delta, 0);
    return { templateParams: [String(waiting.length), by], parts: [
      { type: 'text', text: `Reminder: ${plural(waiting.length, 'increase')} (+${m(total)}/month before move-outs) ${waiting.length === 1 ? 'is' : 'are'} still waiting. The plan expires on ${by}.` },
      { type: 'card', title: 'Still waiting for you', lines: [`${plural(waiting.length, 'increase')}`, `Expires ${by}`], buttons: planButtons, state: 'open' },
    ] };
  }
  return { parts: row.parts as Part[], templateParams: row.templateParams };
}

/**
 * Looks for things the owner should hear about. Each finding has a stable key, so running this
 * every few minutes never repeats an alert. Unit numbers only: no tenant names in owner alerts.
 */
export async function scanAlerts(c: Ctx): Promise<number> {
  let n = 0;
  const units = new Map((await c.o.tx.select().from(s.unit)).map(u => [u.id, u.externalId]));
  for (const r of await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'apply_failed')))
    n += await queueForApprovers(c, { kind: 'alert', urgent: true, key: `alert:apply_failed:${r.id}`, refId: r.id, templateParams: [`Unit ${units.get(r.unitId)}: the rent change didn't go through`],
      parts: [{ type: 'text', text: `I couldn't change the rent for unit ${units.get(r.unitId)} in your system. I'll keep trying; you can also change it by hand from the dashboard.` }, { type: 'link', label: 'See the task', path: '/tasks' }] });
  for (const x of await c.o.tx.select({ n: s.notice, r: s.recommendation }).from(s.notice).innerJoin(s.recommendation, eq(s.recommendation.noticeId, s.notice.id)).where(inArray(s.notice.status, ['bounced', 'failed'])))
    n += await queueForApprovers(c, { kind: 'alert', urgent: true, key: `alert:notice:${x.n.id}`, refId: x.n.id, templateParams: [`Unit ${units.get(x.r.unitId)}: a notice wasn't delivered`],
      parts: [{ type: 'text', text: `The rent notice for unit ${units.get(x.r.unitId)} wasn't delivered (${x.n.status}). The increase won't go ahead until a notice reaches the tenant.` }, { type: 'link', label: 'Fix the address', path: '/tasks' }] });
  const st = (await loadSettings(c));
  for (const site of await c.o.tx.select().from(s.site)) {
    const limit = st.forSite(site.id).stale_after_days * 86_400_000;
    if (site.dataAsOf && c.now.getTime() - site.dataAsOf.getTime() <= limit) continue;
    const since = site.dataAsOf ? localDate(site.dataAsOf, site.timeZone) : 'never';
    n += await queueForApprovers(c, { kind: 'alert', key: `alert:stale:${site.id}:${since}`, refId: site.id, templateParams: [`${site.name}: data is out of date`],
      parts: [{ type: 'text', text: site.dataAsOf ? `${site.name}'s data was last updated on ${since}. I won't send notices or change rents there until it's refreshed.` : `I don't have any data for ${site.name} yet, so I can't price it.` }, { type: 'link', label: 'Upload new data', path: '/imports' }] });
  }
  // Recent invalidations only, found through the audit log, so old history never turns into new alerts.
  const recent = await c.o.tx.select({ id: s.auditEvent.entityId }).from(s.auditEvent).where(and(eq(s.auditEvent.action, 'recommendation.invalidated'), gte(s.auditEvent.at, new Date(c.now.getTime() - 7 * 86_400_000))));
  const dropped = recent.length ? await c.o.tx.select().from(s.recommendation).where(and(inArray(s.recommendation.id, recent.map(r => r.id)), eq(s.recommendation.status, 'invalidated'), ne(s.recommendation.statusReason, 'REPLACED_BY_NEW_PLAN'))) : [];
  for (const r of dropped)
    n += await queueForApprovers(c, { kind: 'alert', key: `alert:invalidated:${r.id}`, refId: r.id, templateParams: [`Unit ${units.get(r.unitId)}: an increase was dropped`],
      parts: [{ type: 'text', text: `I dropped the increase for unit ${units.get(r.unitId)}: ${REASONS[r.statusReason ?? ''] ?? 'something changed since it was approved'}.` }] });
  return n;
}
const REASONS: Record<string, string> = {
  NEW_NOTICE_REQUIRED: 'its date passed, so the tenant would need a new notice',
  NO_SUCCESSFUL_NOTICE: 'no notice reached the tenant',
  BREAKS_CAP: 'it no longer fits your limits',
  RENT_CHANGED: 'the rent changed in your system',
  NOTICE_ALREADY_SENT_THIS_RUN: 'the tenant already had a notice for this plan',
};

/** "Proven lift is in": sent once per conclusive analysis version. */
export async function queueWin(c: Ctx): Promise<number> {
  const a = await analyze(c, 90);
  if (a.status !== 'conclusive' || !a.totalLiftMonthly || a.totalLiftMonthly <= 0) return 0;
  const m = await money(c);
  return queueForApprovers(c, { kind: 'win', key: `win:${a.version}:${a.treated}:${a.control}`, templateParams: [m(a.totalLiftMonthly)], parts: [
    { type: 'text', text: `Proven lift is in: increases earned ${m(a.totalLiftMonthly)}/month more than not raising, after move-outs (90% range ${m(a.totalCi90![0])}–${m(a.totalCi90![1])}).` },
    { type: 'link', label: 'How we measure this', path: '/results' },
  ] });
}
