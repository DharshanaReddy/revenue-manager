import { desc, eq, gte, inArray } from 'drizzle-orm';
import { s } from '@stowly/db';
import { analyze, HOLD_TEXT, listReminders, loadSettings, noticeStyleResults, requireRole, runWhatIf, streetComparison, unitMix, whoIsBehind, type Ctx } from '@stowly/workflows';
import type { Action } from './actions.ts';
import { Activity, type Part } from './parts.ts';
import { loadPlan, plural, resolve, sumDelta } from './plan.ts';

type Ask = Extract<Action, { type: 'ask_question' }>;
const ESTIMATE = 'Estimate based on default assumptions until your own results are in.';
const REASON_TEXT: Record<string, string> = {
  INACTIVE: 'the lease ended', DELINQUENT: 'the tenant is behind on payments', RENT_CHANGED: 'the rent changed', BREAKS_CAP: 'it would now break a limit',
  REPLACED_BY_NEW_PLAN: 'a newer plan replaced it', NEW_NOTICE_REQUIRED: 'its date passed while paused, so it needs a new notice', BOUNCED: 'the notice email bounced',
};

/** Read-only answers. Every figure comes from code; the LLM only chose the topic. */
export async function answer(c: Ctx, q: Ask, act: Activity): Promise<Part[]> {
  await requireRole(c, 'viewer');
  switch (q.topic) {
    case 'unit_mix': {
      const mix = await act.run('Looking at occupancy by size over the last three months', () => unitMix(c), r => plural(r.reduce((a, x) => a + x.metrics.length, 0), 'size'));
      const plan = await loadPlan(c, []);
      const flags = mix.flatMap(x => x.metrics.filter(m => m.flag).map(m => `${m.label} at ${x.site} has been ${m.flag === 'persistently_full' ? 'at least 95% full' : 'at most 70% full'} for three months`));
      const sug = mix.flatMap(x => x.suggestions.map(s0 => ({ ...s0, site: x.site })))[0];
      return [
        { type: 'text', text: flags.length ? `${flags.join('; ')}.` : 'No size has stayed very full or very empty for three months, so I have no unit-mix suggestion.' },
        ...(sug ? [{ type: 'text' as const, text: `One idea: convert ${sug.convert} empty ${sug.fromLabel} into ${sug.into} ${sug.toLabel} at ${sug.site}. That could change rent by about ${plan.money(sug.monthlyDifference)} a month, before conversion costs. It's a suggestion only.` }] : []),
        { type: 'link', label: 'See the numbers and assumptions', path: '/unit-mix' },
      ];
    }
    case 'collections': {
      const behind = await act.run('Checking who is behind on payments', () => whoIsBehind(c), r => plural(r.length, 'tenant'));
      const waiting = await listReminders(c, ['pending_approval']);
      const st = (await loadSettings(c)).org, plan = await loadPlan(c, []);
      if (!behind.length) return [{ type: 'text', text: 'Nobody is behind on payments in your latest data.' }, { type: 'link', label: 'Collections', path: '/collections' }];
      const total = behind.reduce((a, b) => a + b.lease.balanceDue, 0);
      const parts: Part[] = [{ type: 'text', text: `${plural(behind.length, 'tenant')} ${behind.length === 1 ? 'is' : 'are'} behind, ${plan.money(total)} in all, by your records. ${behind.slice(0, 5).map(b => `Unit ${b.unit} at ${b.site.name}: ${plan.money(b.lease.balanceDue)}, ${b.daysLate} days${b.hold && b.hold !== 'NOT_DUE_YET' && b.hold !== 'DONE_FOR_NOW' ? ` (no reminder: ${HOLD_TEXT[b.hold]})` : ''}`).join('; ')}.` }];
      if (!st.collections_enabled) parts.push({ type: 'text', text: 'Payment reminders are off. Set the days and the wording in Settings to switch them on.' });
      else if (waiting.length) parts.push({ type: 'followup', text: `${plural(waiting.length, 'reminder')} ${waiting.length === 1 ? 'is' : 'are'} waiting. Reply "send reminders" or "skip reminders".` });
      return [...parts, { type: 'link', label: 'Collections', path: '/collections' }];
    }
    case 'street_rates': {
      const rows = await act.run('Checking new-customer price suggestions', () => c.o.tx.select().from(s.streetRecommendation).where(eq(s.streetRecommendation.status, 'pending_approval')), r => plural(r.length, 'suggestion'));
      const cmp = await act.run('Comparing earlier changes with sizes that did not change', () => streetComparison(c), r => plural(r.length, 'change'));
      const parts: Part[] = [{ type: 'text', text: rows.length ? rows.slice(0, 5).map(r => r.explanation).join('\n') : 'No new-customer price changes are waiting.' }];
      if (cmp.length) {
        const x = cmp.at(-1)!;
        parts.push({ type: 'text', text: `Last change: ${x.label} at ${x.site} moved ${(x.changeBp / 100).toFixed(1)}%; over the next 28 days its occupancy changed ${x.thisDeltaPts} points${x.othersDeltaPts === null ? '' : `, against ${x.othersDeltaPts} for sizes that didn't change`}. That's a comparison, not proof of cause.` });
      }
      if (rows.length) parts.push({ type: 'followup', text: 'Reply "approve street rates" or "skip street rates".' });
      return [...parts, { type: 'link', label: 'New-customer prices', path: '/street-rates' }];
    }
    case 'notice_styles': {
      const a = await act.run('Comparing move-outs after plain and value-framed letters', () => noticeStyleResults(c), x => `${x.plain.n + x.value.n} letters`);
      const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
      if (a.status === 'not_enough_data') return [{ type: 'text', text: `Not enough data yet: ${a.plain.n} plain and ${a.value.n} value-framed letters have reached 90 days. I need at least 40 of each.` }];
      const rates = `Move-outs within 90 days: ${pct(a.value.rate)} after value-framed letters, ${pct(a.plain.rate)} after plain (difference ${a.diffPts} points, 90% range ${a.ci90[0]} to ${a.ci90[1]}).`;
      const head = a.status === 'value_better' ? `Value-framed letters had ${Math.round((a.relativeFewer ?? 0) * 100)}% fewer move-outs.` : a.status === 'plain_better' ? 'Plain letters had fewer move-outs.' : 'No clear difference between the two styles yet.';
      return [{ type: 'text', text: `${head} ${rates}` }, { type: 'followup', text: 'Reply "use value notices" or "use plain notices" to stop the test and use one style.' }];
    }
    case 'plan_summary': case 'skips': {
      const plan = await act.run('Checking the latest plan', () => loadPlan(c), p => plural(p.items.length, 'increase'));
      const [run] = await c.o.tx.select().from(s.run).orderBy(desc(s.run.createdAt)).limit(1);
      if (!run) return [{ type: 'text', text: "There's no plan yet. Upload your rent roll and I'll make one." }];
      if (q.topic === 'skips') {
        const skips = Object.entries(run.counts).filter(([k]) => k.startsWith('skip:')).sort((a, b) => b[1] - a[1]).slice(0, 4);
        return [{ type: 'text', text: `In the latest plan I left out: ${skips.map(([k, n]) => `${n} ${k.slice(5).toLowerCase().replace(/_/g, ' ')}`).join(', ')}.` }, { type: 'link', label: 'All reasons', path: '/inbox' }];
      }
      const f = run.forecast;
      return [{ type: 'text', text: `${plural(plan.items.length, 'increase')} ${run.mode === 'shadow' ? 'in the shadow plan' : 'waiting for you'}, about ${plan.money(f.extraMonthly.expected)}/month after expected move-outs (likely ${plan.money(f.extraMonthly.p10)}-${plan.money(f.extraMonthly.p90)}).` },
        { type: 'label', text: ESTIMATE }, { type: 'link', label: 'Review', path: '/inbox' }];
    }
    case 'why_unit': {
      const plan = await act.run('Looking up the unit', () => loadPlan(c, ['pending_approval', 'draft', 'approved', 'edited', 'notice_sent', 'applied', 'invalidated', 'rejected']), p => plural(p.items.length, 'recommendation'));
      const r = resolve(plan, q.refs.slice(0, 1));
      if (!r.ok) return [{ type: 'text', text: r.question }];
      const it = r.items.sort((a, b) => (b.rec.id > a.rec.id ? 1 : -1))[0]!;
      const why = it.rec.statusReason && REASON_TEXT[it.rec.statusReason] ? ` It's ${it.rec.status.replace('_', ' ')} because ${REASON_TEXT[it.rec.statusReason]}.` : '';
      return [{ type: 'text', text: it.rec.explanation + why }];
    }
    case 'earned': {
      const since = q.period === 'last_month' ? new Date(c.now.getTime() - 30 * 86_400_000) : q.period === 'all_time' || !q.period ? new Date(0) : new Date(c.now.getTime() - 91 * 86_400_000);
      const plan = await act.run('Adding up applied increases', () => loadPlan(c, ['applied']), p => plural(p.items.length, 'applied increase'));
      const applied = plan.items.filter(i => i.rec.appliedAt && i.rec.appliedAt >= since);
      const lost = await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.status, ['reverted']));
      const label = q.period === 'last_month' ? 'in the last 30 days' : q.period === 'all_time' || !q.period ? 'so far' : 'in the last 3 months';
      if (!applied.length) return [{ type: 'text', text: `No increases have been applied ${label}.` }];
      return [{ type: 'text', text: `${plural(applied.length, 'increase')} applied ${label}, adding ${plan.money(sumDelta(applied))}/month in rent before any move-outs.${lost.length ? ` ${plural(lost.length, 'was', 'were')} reverted.` : ''} For what they earned after move-outs, ask for the proven lift.` }];
    }
    case 'proven_lift': {
      const a = await act.run('Comparing raised tenants with the held-back group', () => analyze(c, 90), x => `${x.treated + x.control} tenants`);
      const plan = await loadPlan(c, []);
      if (a.status === 'not_enough_data') return [{ type: 'text', text: `Not enough data yet: ${a.treated} raised and ${a.control} held-back tenants have reached 90 days. I'll tell you when there's a result.` }];
      const [lo, hi] = a.totalCi90!;
      const head = a.status === 'inconclusive' ? `No clear result yet: the difference could be anywhere from ${plan.money(lo)} to ${plan.money(hi)} a month.` : `Increases earned an estimated ${plan.money(a.totalLiftMonthly!)}/month more than not raising, after move-outs (90% CI ${plan.money(lo)}-${plan.money(hi)}).`;
      return [{ type: 'text', text: head }, { type: 'link', label: 'How we measure this', path: '/results' }];
    }
    case 'what_if_cap': {
      if (!q.pct) return [{ type: 'text', text: 'What cap should I try? For example, "what if I cap at 7%".' }];
      const st = (await loadSettings(c)).org;
      const now = await act.run('Pricing your current plan', () => runWhatIf(c, {}), r => plural(r.proposals.length, 'tenant'));
      const alt = await act.run(`Re-pricing with a ${q.pct}% cap`, () => runWhatIf(c, { max_increase_pct: q.pct! }), r => plural(r.proposals.length, 'tenant'));
      const plan = await loadPlan(c, []);
      const d = alt.forecast.extraMonthly.expected - now.forecast.extraMonthly.expected;
      return [{ type: 'text', text: `With a ${q.pct}% cap: ${plural(alt.forecast.count, 'increase')}, about ${plan.money(alt.forecast.extraMonthly.expected)}/month after expected move-outs (~${alt.forecast.moveOuts.expected.toFixed(1)} move-outs). Your ${st.max_increase_pct}% cap gives ${plan.money(now.forecast.extraMonthly.expected)}, so that's ${d >= 0 ? '+' : '-'}${plan.money(Math.abs(d))}/month.` },
        { type: 'label', text: ESTIMATE }, { type: 'followup', text: `Reply "cap at ${q.pct}%" to make a new plan with it.` }];
    }
    case 'settings': {
      const st = (await loadSettings(c)).org;
      return [{ type: 'text', text: `Goal: ${st.goal.replace('_', ' ')}. Cap ${st.max_increase_pct}% per increase, no increases on sizes under ${st.occupancy_floor_pct}% full, ${st.holdout_pct}% held back to measure results. Mode: ${st.mode === 'shadow' ? 'shadow (nothing sent to tenants)' : st.mode === 'approve_all' ? 'you approve everything' : 'automatic within limits'}.` }, { type: 'link', label: 'Settings', path: '/settings' }];
    }
  }
}
export const recentApplied = (c: Ctx, since: Date) => c.o.tx.select().from(s.recommendation).where(gte(s.recommendation.appliedAt, since));
