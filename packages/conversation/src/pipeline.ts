import { and, desc, eq, gt, inArray, isNull } from 'drizzle-orm';
import { checkEdit, formatMoney } from '@stowly/core';
import { chat, s, withOrg, type OrgDb, type RootDb } from '@stowly/db';
import { isLlmUnavailable, loadPrompt, redact, type Llm } from '@stowly/assistant';
import type { StorageConnector } from '@stowly/connectors';
import { approve, editAmount, getOrg, isWorkflowError, loadSettings, pause, reject, requireRole, resume, revert, runWhatIf, setNoticeStyleMode, startRun, updateSettings, decideStreet, decideReminders, listReminders, noteMixInterest, WorkflowError, type Ctx } from '@stowly/workflows';
import { BUTTON, IntentEnvelope, parseCommand, type Action } from './actions.ts';
import { Activity, toPlainText, type Part } from './parts.ts';
import { answer } from './questions.ts';
import { editTarget, loadPlan, plural, resolve, sumDelta, type Item } from './plan.ts';

export const CONFIRM_TTL_MS = 30 * 60_000;
/** 'session': an identity the caller already verified (signed-in session, signed link, or signed reply address plus matching sender). */
export type Sender = { kind: 'session'; userId: string; orgId: string } | { kind: 'address'; channel: chat.LinkChannel; address: string };
export interface Inbound { channel: chat.Channel; sender: Sender; text: string; providerMessageId?: string }
export interface Deps { db: RootDb; llm: Llm; connector: StorageConnector; now: () => Date; log?: (event: string, data: Record<string, unknown>) => void; live?: ConstructorParameters<typeof Activity>[0] }
export interface Outcome { status: 'ok' | 'duplicate' | 'refused'; parts: Part[]; text: string; orgId?: string; userId?: string; action?: Action['type']; usedLlm?: boolean }

/** What a confirmed action will do, with exact record IDs fixed at the time the summary was shown. */
type Exec =
  | { kind: 'decide'; approve: string[]; reject: string[] }
  | { kind: 'edit'; id: string; newRent: number }
  | { kind: 'set_cap'; pct: number }
  | { kind: 'notice_style'; style: 'experiment' | 'plain' | 'value' }
  | { kind: 'street'; ids: string[]; approve: boolean }
  | { kind: 'reminders'; ids: string[]; approve: boolean }
  | { kind: 'resume' }
  | { kind: 'revert'; ids: string[] };

const GENERIC_REFUSAL = "Sorry, I can't help with that from this number or address. If you work with a storage business that uses this service, ask them to add you.";
const HELP = "I didn't catch that. You can reply APPROVE ALL, DETAILS, or STOP, or ask me something like \"what did increases earn last month?\"";
const text = (t: string): Part => ({ type: 'text', text: t });

async function identify(d: Deps, s0: Sender): Promise<{ userId: string; orgId: string } | null> {
  if (s0.kind === 'session') return { userId: s0.userId, orgId: s0.orgId };
  const rows = await d.db.select().from(chat.channelIdentity).where(and(eq(chat.channelIdentity.channel, s0.channel), eq(chat.channelIdentity.address, s0.address.trim().toLowerCase())));
  const verified = rows.filter(r => r.verifiedAt);
  // An address linked to several organizations is ambiguous over WhatsApp or email: refuse rather than guess.
  return verified.length === 1 ? { userId: verified[0]!.userId, orgId: verified[0]!.memberOrgId } : null;
}
async function store(o: OrgDb, conversationId: string, role: 'owner' | 'ai', channel: chat.Channel, parts: Part[], plain: string, at: Date) {
  await o.tx.insert(chat.chatMessage).values({ orgId: o.orgId, conversationId, role, channel, parts, text: plain, createdAt: at });
}

export async function handleMessage(d: Deps, m: Inbound): Promise<Outcome> {
  const now = d.now();
  if (m.providerMessageId) {
    const [r] = await d.db.insert(chat.inboundReceipt).values({ channel: m.channel, providerMessageId: m.providerMessageId }).onConflictDoNothing().returning();
    if (!r) return { status: 'duplicate', parts: [], text: '' };
  }
  const who = await identify(d, m.sender);
  const refuse = (reason: string): Outcome => { d.log?.('inbound.refused', { channel: m.channel, reason }); return { status: 'refused', parts: [text(GENERIC_REFUSAL)], text: GENERIC_REFUSAL }; };
  if (!who) return refuse('unverified');
  const scoped = <T>(fn: (c: Ctx, conv: string) => Promise<T>) => withOrg(d.db, who.orgId, async o => {
    const c: Ctx = { o, actor: { kind: 'user', userId: who.userId }, now };
    const [conv] = await o.tx.insert(chat.conversation).values({ orgId: o.orgId, userId: who.userId }).onConflictDoUpdate({ target: [chat.conversation.orgId, chat.conversation.userId], set: { userId: who.userId } }).returning();
    return fn(c, conv!.id);
  });
  const member = await scoped(async (c, conv) => {
    const [mm] = await c.o.tx.select().from(s.membership).where(eq(s.membership.userId, who.userId));
    if (!mm) return null;
    await store(c.o, conv, 'owner', m.channel, [text(m.text)], m.text, now);
    const tenants = await c.o.tx.select({ name: s.tenant.name, email: s.tenant.email }).from(s.tenant);
    const plan = await loadPlan(c);
    return { tenants, context: plan.items.length ? `Current plan: ${plural(plan.items.length, 'increase')} waiting.` : 'No plan is waiting.' };
  });
  if (!member) return refuse('not_a_member');

  // 1. Exact commands and buttons never need the LLM.
  let action = parseCommand(m.text), usedLlm = false;
  if (!action) {
    try {
      const p = loadPrompt('intent');
      const safe = redact(m.text.slice(0, 2000), { names: member.tenants.map(t => t.name), emails: member.tenants.flatMap(t => (t.email ? [t.email] : [])) });
      action = (await d.llm.json({ system: p.text, user: `Owner message:\n${safe}\n\nContext: ${member.context}`, schema: IntentEnvelope })).action;
      usedLlm = true;
      d.log?.('llm.ok', { where: 'intent' });
    } catch (e) {
      if (!isLlmUnavailable(e)) throw e;
      d.log?.('llm.fallback', { where: 'intent', reason: e.message });
      action = { type: 'unknown' };
    }
  }
  const act = action;
  let after: (() => Promise<Part[]>) | null = null;
  const parts = await scoped(async c => {
    const r = await decide(c, act, d);
    after = r.after ?? null;
    return r.parts;
  });
  if (after) parts.push(...await (after as () => Promise<Part[]>)());
  await scoped((c, conv) => store(c.o, conv, 'ai', m.channel, parts, toPlainText(parts), now));
  return { status: 'ok', parts, text: toPlainText(parts), orgId: who.orgId, userId: who.userId, action: act.type, usedLlm };
}

interface Decision { parts: Part[]; after?: () => Promise<Part[]> }
const say = (...p: Part[]): Decision => ({ parts: p });
function friendly(e: unknown): string {
  if (!isWorkflowError(e)) throw e;
  if (e.code === 'FORBIDDEN') return 'Only an owner or manager can do that. I can still answer questions.';
  if (e.code === 'PAUSED') return "I'm paused, so nothing will change. Reply RESUME when you want me to carry on.";
  if (e.code === 'NOT_READY' && /Shadow/.test(e.message)) return "I'm in shadow mode, so nothing is sent to tenants and nothing can be approved yet. You can switch modes in Settings.";
  return e.message;
}
/** Runs a change inside a savepoint, so a refusal leaves no partial writes. */
async function attempt(c: Ctx, fn: (c: Ctx) => Promise<Part[]>): Promise<Part[]> {
  try { return await c.o.tx.transaction(async tx => fn({ ...c, o: { orgId: c.o.orgId, tx: tx as unknown as OrgDb['tx'] } })); } catch (e) { return [text(friendly(e))]; }
}

async function ask(c: Ctx, exec: Exec, summary: string, runId: string | null, lines: string[] = []): Promise<Decision> {
  try { await requireRole(c, exec.kind === 'set_cap' || exec.kind === 'notice_style' ? 'owner' : 'manager'); } catch (e) { return say(text(friendly(e))); }
  // A new request replaces any older one waiting from this person.
  await c.o.tx.update(chat.pendingConfirmation).set({ usedAt: c.now, outcome: 'replaced' }).where(and(eq(chat.pendingConfirmation.userId, userOf(c)), isNull(chat.pendingConfirmation.usedAt)));
  const [p] = await c.o.tx.insert(chat.pendingConfirmation).values({ orgId: c.o.orgId, userId: userOf(c), action: exec, summary, runId, expiresAt: new Date(c.now.getTime() + CONFIRM_TTL_MS), createdAt: c.now }).returning();
  return say({ type: 'card', title: summary, lines, buttons: [{ label: 'Confirm', payload: BUTTON.confirm }, { label: 'Cancel', payload: BUTTON.cancel }], state: 'open', confirmationId: p!.id }, { type: 'label', text: 'Reply YES to confirm. This expires in 30 minutes.' });
}
const userOf = (c: Ctx) => (c.actor.kind === 'user' ? c.actor.userId : 'system');

async function decide(c: Ctx, a: Action, d: Deps): Promise<Decision> {
  const act = new Activity(d.live);
  const withChips = (p: Part[]): Decision => ({ parts: [...act.parts, ...p] });
  switch (a.type) {
    case 'pause': {
      const r = await attempt(c, async x => { const p = await pause(x); return [{ type: 'result', label: 'Paused: no plans, notices or rent changes' }, ...(p.held ? [{ type: 'result' as const, label: `${plural(p.held, 'increase')} on hold` }] : [])]; });
      return say(...r, { type: 'followup', text: 'Done. Reply RESUME whenever you want me to carry on.' });
    }
    case 'not_now': case 'cancel': {
      const n = await c.o.tx.update(chat.pendingConfirmation).set({ usedAt: c.now, outcome: 'cancelled' }).where(and(eq(chat.pendingConfirmation.userId, userOf(c)), isNull(chat.pendingConfirmation.usedAt))).returning();
      return say(text(a.type === 'not_now' ? "No problem. The plan stays here until it expires; nothing changes in the meantime." : n.length ? 'Cancelled. Nothing changed.' : 'Okay, nothing changed.'));
    }
    case 'confirm': return confirm(c, d);
    case 'resume': {
      const held = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'held'));
      return ask(c, { kind: 'resume' }, held.length ? `Resume, and carry on with ${plural(held.length, 'held increase')}?` : 'Resume weekly plans?', null);
    }
    case 'approve_all': case 'approve': case 'approve_all_except': case 'reject': {
      const plan = await act.run('Checking your plan', () => loadPlan(c), p => plural(p.items.length, 'increase'));
      if (plan.mode === 'shadow' || !plan.items.some(i => i.rec.status === 'pending_approval')) return withChips([text(plan.mode === 'shadow' ? friendly(new WorkflowError('NOT_READY', 'Shadow')) : 'Nothing is waiting for approval right now.')]);
      const pending = plan.items.filter(i => i.rec.status === 'pending_approval');
      let yes: Item[] = [], no: Item[] = [];
      if (a.type === 'approve_all') yes = pending;
      else {
        const r = resolve({ ...plan, items: pending }, a.refs);
        if (!r.ok) return withChips([text(r.question)]);
        if (a.type === 'approve') yes = r.items;
        else if (a.type === 'reject') no = r.items;
        else { no = r.items; yes = pending.filter(i => !no.includes(i)); }
      }
      const units = (xs: Item[]) => xs.slice(0, 6).map(i => i.unitNo).join(', ') + (xs.length > 6 ? '…' : '');
      const parts = [yes.length && `Approve ${plural(yes.length, 'increase')} (+${plan.money(sumDelta(yes))}/month before move-outs)`, no.length && `skip ${plural(no.length, 'unit')} (${units(no)})`].filter(Boolean).join(' and ');
      const d0 = await ask(c, { kind: 'decide', approve: yes.map(i => i.rec.id), reject: no.map(i => i.rec.id) }, `${parts[0]!.toUpperCase()}${parts.slice(1)}?`, plan.runId);
      return { parts: [...act.parts, ...d0.parts] };
    }
    case 'edit_amount': {
      const plan = await loadPlan(c);
      const r = resolve({ ...plan, items: plan.items.filter(i => i.rec.status === 'pending_approval') }, [a.ref]);
      if (!r.ok) return say(text(r.question));
      if (r.items.length !== 1) return say(text(`That matches ${plural(r.items.length, 'unit')}. Which unit number?`));
      const it = r.items[0]!, t = editTarget(it, a.amount, plan.currency);
      if (!t) return say(text(`I couldn't read "${a.amount}" as an amount.`));
      const [type] = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.id, (await c.o.tx.select().from(s.unit).where(eq(s.unit.id, it.rec.unitId)))[0]!.unitTypeId));
      const check = checkEdit(it.rec.currentRent, type!.streetRate ?? it.rec.streetRateAtCalc, t.newRent, (await loadSettings(c)).forSite(it.rec.siteId));
      if (!check.ok) return say(text(check.code === 'ABOVE_CAP' ? `${plan.money(t.newRent)} is above your limits for unit ${it.unitNo}. The most I can set is ${plan.money(check.maxAllowed)} (+${plan.money(check.maxAllowed - it.rec.currentRent)}).` : `The new rent has to be above the current ${plan.money(it.rec.currentRent)}.`));
      return ask(c, { kind: 'edit', id: it.rec.id, newRent: t.newRent }, `Set unit ${it.unitNo} to ${plan.money(t.newRent)}/month (+${plan.money(t.newRent - it.rec.currentRent)}, was +${plan.money(it.rec.delta)}) and approve it?`, plan.runId,
        t.read === 'increase_by' ? [`I read ${a.amount} as the increase, not the new rent.`] : []);
    }
    case 'set_cap': {
      const cur = await act.run('Pricing your current plan', () => runWhatIf(c, {}), r => plural(r.proposals.length, 'tenant'));
      const alt = await act.run(`Re-pricing with a ${a.pct}% cap`, () => runWhatIf(c, { max_increase_pct: a.pct }), r => plural(r.proposals.length, 'tenant'));
      const plan = await loadPlan(c);
      const d0 = await ask(c, { kind: 'set_cap', pct: a.pct }, `Change your cap to ${a.pct}% and make a new plan?`, null, [
        `${plural(alt.forecast.count, 'increase')}, about ${plan.money(alt.forecast.extraMonthly.expected)}/month after expected move-outs (now ${plan.money(cur.forecast.extraMonthly.expected)})`,
        'Anything already approved stays as it is', 'Estimate based on default assumptions']);
      return { parts: [...act.parts, ...d0.parts] };
    }
    case 'revert': {
      const plan = await loadPlan(c, ['approved', 'edited', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply', 'apply_failed', 'held', 'applied']);
      const r = resolve(plan, a.refs);
      if (!r.ok) return say(text(r.question));
      const lines = r.items.map(i => `Unit ${i.unitNo}: ${i.rec.status === 'applied' ? 'restore the old rent' : i.rec.status === 'approved' || i.rec.status === 'edited' ? 'cancel before any notice' : 'cancel and send the tenant a correction'}`);
      return ask(c, { kind: 'revert', ids: r.items.map(i => i.rec.id) }, `Undo ${plural(r.items.length, 'increase')}?`, null, lines);
    }
    case 'show_details': {
      const plan = await act.run('Checking your plan', () => loadPlan(c), p => plural(p.items.length, 'increase'));
      let items = plan.items;
      if (a.refs.length) { const r = resolve(plan, a.refs); if (!r.ok) return withChips([text(r.question)]); items = r.items; }
      if (!items.length) return withChips([text('There are no increases in the current plan.')]);
      const top = [...items].sort((x, y) => y.rec.delta - x.rec.delta).slice(0, 5);
      return withChips([text(top.map(i => i.rec.explanation).join('\n')), ...(items.length > 5 ? [{ type: 'link' as const, label: `All ${items.length}`, path: '/inbox' }] : [])]);
    }
    case 'unit_mix_interest': {
      await noteMixInterest(c, a.interested);
      return say(text(a.interested ? "Noted. Nothing changes on my side: it's a suggestion for you to cost up with your contractor. I'll keep watching how those sizes do." : 'Okay, I\'ll leave it.'));
    }
    case 'decide_street_rates': {
      const recs = await act.run('Checking new-customer price suggestions', () => c.o.tx.select({ r: s.streetRecommendation, t: s.unitType, site: s.site }).from(s.streetRecommendation)
        .innerJoin(s.unitType, eq(s.unitType.id, s.streetRecommendation.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.streetRecommendation.siteId)).where(eq(s.streetRecommendation.status, 'pending_approval')), r => plural(r.length, 'suggestion'));
      if (!recs.length) return withChips([text('No new-customer price changes are waiting.')]);
      const org = await getOrg(c), f = (n: number) => formatMoney(n, org.currency, org.locale);
      const lines = recs.slice(0, 6).map(({ r, t, site }) => `${t.label} at ${site.name}: ${f(r.currentRate)} → ${f(r.proposedRate)}`);
      const d0 = await ask(c, { kind: 'street', ids: recs.map(x => x.r.id), approve: a.approve }, `${a.approve ? 'Change' : 'Skip'} ${plural(recs.length, 'new-customer price')}?`, null, [...lines, ...(recs.length > 6 ? [`and ${recs.length - 6} more`] : []), ...(a.approve ? ['Tenants already renting are not affected'] : [])]);
      return { parts: [...act.parts, ...d0.parts] };
    }
    case 'decide_reminders': {
      // Collections (D47): the same confirm step as everything else. Unit numbers and amounts only, no names.
      const rows = await act.run('Checking payment reminders', () => listReminders(c, ['pending_approval']), r => plural(r.length, 'reminder'));
      if (!rows.length) return withChips([text('No payment reminders are waiting.')]);
      const org = await getOrg(c), f = (n: number) => formatMoney(n, org.currency, org.locale);
      const lines = rows.slice(0, 6).map(({ r, unit, site }) => `Unit ${unit} at ${site}: ${f(r.balanceDue)} owed, day ${r.dayMark} reminder`);
      const d0 = await ask(c, { kind: 'reminders', ids: rows.map(x => x.r.id), approve: a.approve }, `${a.approve ? 'Send' : 'Skip'} ${plural(rows.length, 'payment reminder')}?`, null,
        [...lines, ...(rows.length > 6 ? [`and ${rows.length - 6} more`] : []), ...(a.approve ? ['Each is checked against today’s data first; anyone who has paid is skipped'] : [])]);
      return { parts: [...act.parts, ...d0.parts] };
    }
    case 'set_notice_style': {
      const what = a.style === 'experiment' ? 'Keep testing plain against value-framed letters' : a.style === 'value' ? 'Stop the letter test and send value-framed letters to everyone' : 'Stop the letter test and send plain letters to everyone';
      return ask(c, { kind: 'notice_style', style: a.style }, `${what}?`, null, ['Letters already sent are not changed']);
    }
    case 'ask_question': return withChips(await answer(c, a, act).then(p => p, e => [text(friendly(e))]));
    case 'unknown': return say(text(HELP));
  }
}

async function confirm(c: Ctx, d: Deps): Promise<Decision> {
  const [p] = await c.o.tx.select().from(chat.pendingConfirmation)
    .where(and(eq(chat.pendingConfirmation.userId, userOf(c)), isNull(chat.pendingConfirmation.usedAt))).orderBy(desc(chat.pendingConfirmation.createdAt)).limit(1);
  if (!p) return say(text('There is nothing waiting for your OK.'));
  // Single use: the conditional update means a duplicate YES finds nothing.
  const [claimed] = await c.o.tx.update(chat.pendingConfirmation).set({ usedAt: c.now }).where(and(eq(chat.pendingConfirmation.id, p.id), isNull(chat.pendingConfirmation.usedAt), gt(chat.pendingConfirmation.expiresAt, c.now))).returning();
  if (!claimed) { await c.o.tx.update(chat.pendingConfirmation).set({ usedAt: c.now, outcome: 'expired' }).where(eq(chat.pendingConfirmation.id, p.id)); return say(text('That request expired, so nothing changed. Ask again and I will check the numbers fresh.')); }
  const [planRun] = p.runId ? await c.o.tx.select().from(s.run).where(eq(s.run.id, p.runId)) : [];
  if (planRun && planRun.status !== 'completed') return say(text('A newer plan replaced that one, so nothing changed. Want to see the new plan?'));
  const x = p.action as Exec;
  const org = await getOrg(c);
  if (x.kind === 'revert') return { parts: [], after: () => runReverts(c.o.orgId, userOf(c), x.ids, d) };
  const parts = await attempt(c, async cc => {
    switch (x.kind) {
      case 'decide': {
        const out: Part[] = [];
        if (x.approve.length) {
          const r = await approve(cc, x.approve);
          const done = [...r.changed, ...r.alreadyDone];
          const recs = done.length ? await cc.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.id, done)) : [];
          out.push({ type: 'result', label: `Approved ${plural(done.length, 'increase')}` });
          const first = recs.map(q => q.noticeScheduledAt).filter((q): q is Date => !!q).sort((a, b) => a.getTime() - b.getTime())[0];
          if (first) out.push({ type: 'result', label: `Notices go out from ${new Intl.DateTimeFormat(org.locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }).format(first)} UTC` });
          if (r.refused.length) out.push(text(`${plural(r.refused.length, 'item')} had already changed, so I left ${r.refused.length === 1 ? 'it' : 'them'} alone.`));
        }
        if (x.reject.length) { const r = await reject(cc, x.reject, 'Skipped by owner in chat'); out.push({ type: 'result', label: `Skipped ${plural(r.changed.length + r.alreadyDone.length, 'unit')}` }); }
        return [...out, { type: 'followup', text: "Done. Each tenant gets their notice first, and I'll tell you if anything changes before it goes out." }];
      }
      case 'edit': {
        const r = await editAmount(cc, x.id, x.newRent);
        return [{ type: 'result', label: `Unit set to +${(await loadPlan(cc, [])).money(r.delta)}/month and approved` }];
      }
      case 'set_cap': {
        await updateSettings(cc, { max_increase_pct: x.pct });
        const run = await startRun(cc, 'manual');
        const [n] = await cc.o.tx.select().from(s.run).where(eq(s.run.id, run.runId));
        return [{ type: 'result', label: `Cap set to ${x.pct}%` }, { type: 'result', label: `New plan: ${plural(n!.forecast.count, 'increase')}` }, { type: 'followup', text: 'Reply DETAILS to see it, or APPROVE ALL.' }];
      }
      case 'street': {
        const n = await decideStreet(cc, x.ids, x.approve);
        return [{ type: 'result', label: x.approve ? `${plural(n, 'new-customer price')} approved` : `${plural(n, 'suggestion')} skipped` }, ...(x.approve ? [{ type: 'followup' as const, text: "I'll update them in your system, or give you a task if it can't be done automatically." }] : [])];
      }
      case 'reminders': {
        const n = await decideReminders(cc, x.ids, x.approve);
        return [{ type: 'result', label: x.approve ? `${plural(n, 'reminder')} approved` : `${plural(n, 'reminder')} skipped` }, ...(x.approve ? [{ type: 'followup' as const, text: 'They go out by email in the next few minutes, after a last check that the balance is still owed.' }] : [])];
      }
      case 'notice_style': {
        await setNoticeStyleMode(cc, x.style);
        return [{ type: 'result', label: x.style === 'experiment' ? 'Letter test running' : `Using ${x.style === 'value' ? 'value-framed' : 'plain'} letters for everyone` }];
      }
      case 'resume': {
        const r = await resume(cc, 'keep');
        return [{ type: 'result', label: 'Resumed' }, ...(r.invalidated ? [text(`${plural(r.invalidated, 'increase')} passed their date while paused and need a new notice, so I dropped them.`)] : [])];
      }
    }
  });
  return say(...parts);
}

async function runReverts(orgId: string, userId: string, ids: string[], d: Deps): Promise<Part[]> {
  const out: Part[] = [];
  for (const id of ids) {
    try {
      const r = await revert(d.db, orgId, { kind: 'user', userId }, id, d.connector, d.now());
      out.push({ type: 'result', label: r === 'cancelled' ? 'Cancelled before any notice' : r === 'reverted' ? 'Undone; the tenant will get a correction if they had a notice' : r === 'manual_restore' ? 'Restore task created: change the rent back in your system' : 'Already undone' });
    } catch (e) { out.push(text(friendly(e))); }
  }
  return out;
}

/** For tests and the dashboard: start an identity link. The code goes out through the channel being verified. */
export { toPlainText };
