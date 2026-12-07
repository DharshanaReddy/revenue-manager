import { and, eq, gte, inArray, ne } from 'drizzle-orm';
import { formatMoney, localDate, MONTH_NAMES } from '@stowly/core';
import { chat, s } from '@stowly/db';
import { analyze, getOrg, listReminders, loadSettings, siteSeasons, unitMix, weeklyReport, type Ctx } from '@stowly/workflows';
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
  const mo = f.moveOuts.expected.toFixed(1);
  const head = `I've found ${plural(tenants, 'tenant')} paying below market across ${plural(sites, 'site')}. Raising them within your ${cap}% limit adds about ${m(f.extraMonthly.expected)}/month (likely range ${m(f.extraMonthly.p10)}–${m(f.extraMonthly.p90)}), with ~${mo} expected move-outs.`;
  // Seasonal holds (D37), in the owner's words: which site, which month, and why.
  const seasons = await siteSeasons(c);
  const deferred = (await c.o.tx.select().from(s.leaseSkip).where(and(eq(s.leaseSkip.runId, runId), eq(s.leaseSkip.reason, 'SEASONAL_DEFER')))).map(k => k.detail ?? '');
  const groups = new Map<string, number>();
  for (const d of deferred) groups.set(d, (groups.get(d) ?? 0) + 1);
  const seasonal = [...groups].map(([d, n]) => {
    const [site, m] = d.split('|'), month = MONTH_NAMES[Number(m) - 1] ?? 'that month';
    const ss = [...seasons.values()].find(x => x.name === site);
    const why = ss?.blackout.includes(Number(m)) ? `you asked me to avoid ${month} at ${site}` : `that's when your ${site} move-outs usually spike`;
    return `I've held ${plural(n, 'increase')} until after ${month}; ${why}.`;
  }).join(' ');
  const parts: Part[] = [
    ...(shadow ? [{ type: 'label' as const, text: 'Shadow mode – nothing sent to tenants' }] : []),
    { type: 'text', text: shadow ? `${head} This is what I would do; nothing will be sent while you're in shadow mode.` : `${head} Want the details, or approve all?` },
    ...(seasonal ? [{ type: 'text' as const, text: seasonal }] : []),
    { type: 'card', title: `${plural(recs.length, 'increase')}, ${shadow ? 'for review only' : 'ready when you are'}`, lines: [`+${m(f.extraMonthly.expected)}/month expected`, `~${mo} likely move-outs`, ...(held ? [`${held} held back to measure results`] : [])], buttons: shadow ? [{ label: 'Review', payload: BUTTON.review }] : planButtons, state: 'open' },
    { type: 'link', label: 'Open the plan', path: '/inbox' },
  ];
  return { kind: 'plan_ready', key: `plan:${runId}`, refId: runId, parts, templateParams: [String(tenants), String(sites), m(f.extraMonthly.expected), m(f.extraMonthly.p10), m(f.extraMonthly.p90), mo] };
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
  if (row.kind === 'street_plan') return streetMessage(c);
  if (row.kind === 'unit_mix') return mixMessage(c);
  if (row.kind === 'collections') return collectionsMessage(c);
  if (row.kind === 'weekly_report') { const m = await weeklyMessage(c); return { parts: m.parts, templateParams: m.templateParams }; }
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
  // D33: an outside system reported something about a tenant who already has their notice. The owner decides.
  const SIGNAL_TEXT: Record<string, string> = { delinquent: 'fell behind on payments', move_out_requested: 'asked to move out', complaint_logged: 'logged a complaint' };
  for (const x of await c.o.tx.select({ t: s.manualTask, r: s.recommendation }).from(s.manualTask).innerJoin(s.recommendation, eq(s.recommendation.id, s.manualTask.recommendationId)).where(and(eq(s.manualTask.kind, 'review_signal'), eq(s.manualTask.status, 'open')))) {
    const unit = units.get(x.r.unitId), what = SIGNAL_TEXT[(x.t.detail as { signal?: string } | null)?.signal ?? ''] ?? 'was flagged by another system';
    n += await queueForApprovers(c, { kind: 'alert', urgent: true, key: `alert:review:${x.t.id}`, refId: x.r.id, templateParams: [`Unit ${unit}: tenant ${what} after their notice`],
      parts: [
        { type: 'text', text: `The tenant in unit ${unit} ${what}, but their increase notice has already gone out. Undo the increase (they'll get a correction letter) or keep it?` },
        { type: 'card', title: `Unit ${unit}: undo or keep?`, lines: ['Nothing changes until you decide'], buttons: [{ label: 'Undo increase', payload: `UNDO ${unit}` }], state: 'open' },
        { type: 'link', label: 'Keep it, or see details', path: '/tasks' },
      ] });
  }
  const st = (await loadSettings(c));
  for (const site of await c.o.tx.select().from(s.site)) {
    const limit = st.forSite(site.id).stale_after_days * 86_400_000;
    if (site.dataAsOf && c.now.getTime() - site.dataAsOf.getTime() <= limit) continue;
    const since = site.dataAsOf ? localDate(site.dataAsOf, site.timeZone) : 'never';
    n += await queueForApprovers(c, { kind: 'alert', key: `alert:stale:${site.id}:${since}`, refId: site.id, templateParams: [`${site.name}: data is out of date`],
      parts: [{ type: 'text', text: site.dataAsOf ? `${site.name}'s data was last updated on ${since}. I won't send notices or change rents there until it's refreshed.` : `I don't have any data for ${site.name} yet, so I can't price it.` }, { type: 'link', label: 'See your sites', path: '/settings#sites' }] });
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

/** The short weekly message: headline numbers from the report, with a link to the full page. Once per week. */
export async function weeklyMessage(c: Ctx): Promise<Draft> {
  const r = await weeklyReport(c), m = await money(c);
  const lift = r.lift.status === 'conclusive' ? `Proven lift: +${m(r.lift.totalLiftMonthly!)}/month after move-outs.` : r.lift.status === 'inconclusive' ? 'Proven lift: no clear result yet.' : 'Proven lift: not enough data yet.';
  const lines = [
    `Earning +${m(r.earningMonthly)}/month from applied increases (${m(r.earningAnnual)} a year)`,
    `${r.scheduled.count} scheduled, ${r.pending.count} waiting for you`,
    ...(r.week.invalidated + r.week.failed + r.week.reverted ? [`This week: ${r.week.invalidated} dropped, ${r.week.failed} failed, ${r.week.reverted} undone`] : []),
    lift,
  ];
  return {
    kind: 'weekly_report', key: `weekly:${r.period}`,
    templateParams: [`+${m(r.earningMonthly)}/month from applied increases; ${r.pending.count} waiting for you`],
    parts: [
      { type: 'text', text: `Your week (${r.period}): ${r.week.applied} increase${r.week.applied === 1 ? '' : 's'} took effect.` },
      { type: 'card', title: 'Weekly report', lines, buttons: [], state: 'open' },
      { type: 'followup', text: r.nextSteps[0]! },
      { type: 'link', label: 'Full report', path: '/report' },
    ],
  };
}
export async function queueWeeklyReport(c: Ctx): Promise<number> { return queueForApprovers(c, await weeklyMessage(c)); }

/** "New-customer price suggestions": built from the waiting suggestions at send time; dropped if none are left. */
export async function streetMessage(c: Ctx): Promise<{ parts: Part[]; templateParams: string[] } | null> {
  const rows = await c.o.tx.select({ r: s.streetRecommendation, t: s.unitType, site: s.site }).from(s.streetRecommendation)
    .innerJoin(s.unitType, eq(s.unitType.id, s.streetRecommendation.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.streetRecommendation.siteId))
    .where(eq(s.streetRecommendation.status, 'pending_approval'));
  if (!rows.length) return null;
  const m = await money(c);
  const up = rows.filter(x => x.r.delta > 0).length, down = rows.length - up;
  return {
    templateParams: [String(rows.length)],
    parts: [
      { type: 'text', text: `I've looked at your prices for new customers: ${[up && `${plural(up, 'size')} could go up`, down && `${plural(down, 'size')} could come down`].filter(Boolean).join(' and ')}, all within your weekly limit. Tenants already renting aren't affected.` },
      { type: 'card', title: `${plural(rows.length, 'new-customer price')} to review`, lines: rows.slice(0, 4).map(x => `${x.t.label} at ${x.site.name}: ${m(x.r.currentRate)} → ${m(x.r.proposedRate)}`), buttons: [{ label: 'Approve', payload: 'APPROVE STREET RATES' }, { label: 'Show me', payload: 'SHOW STREET RATES' }, { label: 'Not now', payload: 'NOT NOW' }], state: 'open' },
      { type: 'link', label: 'Review them', path: '/street-rates' },
    ],
  };
}
export async function queueStreetPlan(c: Ctx, period: string): Promise<number> {
  const msg = await streetMessage(c);
  return msg ? queueForApprovers(c, { kind: 'street_plan', key: `street:${period}`, ...msg }) : 0;
}

/** The monthly unit-mix idea (D43): the best suggestion, as a card. Suggestions only. */
export async function mixMessage(c: Ctx): Promise<{ parts: Part[]; templateParams: string[] } | null> {
  const mix = await unitMix(c);
  const best = mix.flatMap(x => x.suggestions.map(s0 => ({ ...s0, site: x.site }))).sort((a, b) => b.monthlyDifference - a.monthlyDifference)[0];
  if (!best || best.monthlyDifference <= 0) return null;
  const m = await money(c);
  const idea = `convert ${best.convert} ${best.fromLabel} into ${best.into} ${best.toLabel} at ${best.site}`;
  return {
    templateParams: [idea],
    parts: [
      { type: 'text', text: `${best.toLabel} at ${best.site} has been at least 95% full for three months, while ${best.fromLabel} has been at most 70% full. An idea, if you want it:` },
      { type: 'card', title: `Convert ${best.convert} ${best.fromLabel} into ${best.into} ${best.toLabel}?`, lines: [`About ${m(best.monthlyDifference)} a month more rent, before conversion costs`, 'Reversible; nothing changes unless you do it', 'Based on your own occupancy and prices'], buttons: [{ label: 'Interested', payload: 'INTERESTED IN UNIT MIX' }, { label: 'Show the numbers', payload: 'SHOW UNIT MIX' }, { label: 'Not now', payload: 'NOT NOW' }], state: 'open' },
      { type: 'link', label: 'Numbers and assumptions', path: '/unit-mix' },
    ],
  };
}
export async function queueUnitMix(c: Ctx, month: string): Promise<number> {
  const msg = await mixMessage(c);
  return msg ? queueForApprovers(c, { kind: 'unit_mix', key: `mix:${month}`, ...msg }) : 0;
}


/** Collections (D47): "payment reminders ready", rebuilt from what is still waiting at send time. Unit numbers only. */
export async function collectionsMessage(c: Ctx): Promise<{ parts: Part[]; templateParams: string[] } | null> {
  const rows = await listReminders(c, ['pending_approval']);
  if (!rows.length) return null;
  const m = await money(c), total = rows.reduce((a, x) => a + x.r.balanceDue, 0);
  return {
    templateParams: [String(rows.length)],
    parts: [
      { type: 'label', text: 'Collections' },
      { type: 'text', text: `${plural(rows.length, 'tenant')} ${rows.length === 1 ? 'has' : 'have'} reached one of your reminder days, ${m(total)} in all by your records. I've drafted a polite email for each, using your wording. Nothing is sent until you say so.` },
      { type: 'card', title: `${plural(rows.length, 'payment reminder')} ready`, lines: [...rows.slice(0, 4).map(x => `Unit ${x.unit} at ${x.site}: ${m(x.r.balanceDue)} owed, day ${x.r.dayMark} reminder`), 'Checked again before sending: anyone who has paid is skipped'], buttons: [{ label: 'Send', payload: 'SEND REMINDERS' }, { label: 'Show me', payload: 'SHOW REMINDERS' }, { label: 'Not now', payload: 'NOT NOW' }], state: 'open' },
      { type: 'link', label: 'Review them', path: '/collections' },
    ],
  };
}
export async function queueCollections(c: Ctx, day: string): Promise<number> {
  const msg = await collectionsMessage(c);
  return msg ? queueForApprovers(c, { kind: 'collections', key: `collections:${day}`, ...msg }) : 0;
}
