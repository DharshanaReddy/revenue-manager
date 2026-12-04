import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { PDFDocument, rgb } from 'pdf-lib';
import { addDays, checkEdit, checkEligibility, effectiveDate, formatMoney, localDate, type SkipReason } from '@stowly/core';
import { lockOrg, s, withOrg, type RootDb } from '@stowly/db';
import { actorId, getOrg, log, openTask, requireRole, transition, WorkflowError, type Actor, type Ctx, type Rec } from './base.ts';
import { loadLeases, type LoadedLease } from './runs.ts';
import { seasonalDate, siteSeasons } from './seasons.ts';
import { chooseStyle, styleExtras, valuePoints } from './notice-styles.ts';
import { loadSettings } from './setup.ts';

export interface TenantMailer {
  /** Must not send twice for the same idempotencyKey. Throws on failure. */
  send(m: { to: string; subject: string; body: string; idempotencyKey: string }): Promise<{ providerId: string }>;
}
export const FRESH_MS = 48 * 3600_000; // D21
export const MAX_ATTEMPTS = 5;
export const backoff = (now: Date, attempts: number): Date => new Date(now.getTime() + 5 * 60_000 * 4 ** (attempts - 1));
const SYSTEM: Actor = { kind: 'system' };

export type Check = { ok: true; lease: LoadedLease } | { ok: false; kind: 'invalid'; reason: string } | { ok: false; kind: 'wait'; reason: 'STALE_DATA' | 'LEASE_MISSING_FROM_IMPORT' };
const BLOCKING: readonly SkipReason[] = ['INACTIVE', 'MISSING_DATA', 'EXCLUDED', 'DELINQUENT', 'INCREASE_ALREADY_PENDING', 'TOO_SOON_SINCE_INCREASE'];
/** Runs before a notice and again before applying. */
export async function revalidate(c: Ctx, rec: Rec): Promise<Check> {
  const [l] = await loadLeases(c, { leaseId: rec.leaseId, ignoreRecId: rec.id });
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  if (!site!.dataAsOf || c.now.getTime() - site!.dataAsOf.getTime() > FRESH_MS) return { ok: false, kind: 'wait', reason: 'STALE_DATA' };
  const [row] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, rec.leaseId));
  if (row!.status === 'missing_from_import') return { ok: false, kind: 'wait', reason: 'LEASE_MISSING_FROM_IMPORT' };
  const input = { ...l!.input, held: false };
  const bad = checkEligibility(input, l!.settings, l!.siteToday);
  if (bad && BLOCKING.includes(bad.reason)) return { ok: false, kind: 'invalid', reason: bad.reason };
  if (input.currentRent !== rec.currentRent) return { ok: false, kind: 'invalid', reason: 'RENT_CHANGED' };
  if (!checkEdit(rec.currentRent, input.streetRate!, rec.proposedRent, l!.settings).ok) return { ok: false, kind: 'invalid', reason: 'BREAKS_CAP' };
  return { ok: true, lease: l! };
}

export interface Line { unitLabel: string; currentRent: string; newRent: string; effectiveDate: string; contact: string; marketLine?: string | null }
/**
 * Locked parts come from code and are always present: each unit's current rent, new rent and effective date,
 * the contact details, and the operator's required wording. The operator edits only greeting and closing.
 * Value-framed adds the owner's approved value points and, per unit, the market line when it is true.
 */
export function renderNotice(t: { greeting: string; closing: string; requiredWording: string }, lines: Line[], value?: { points: string[] }): string {
  const facts = [...lines].sort((a, b) => a.unitLabel.localeCompare(b.unitLabel, 'en', { numeric: true }))
    .map(l => `${l.unitLabel}\n  Current rent: ${l.currentRent} per month\n  New rent: ${l.newRent} per month\n  Effective date: ${l.effectiveDate}${value && l.marketLine ? `\n  ${l.marketLine}` : ''}`).join('\n\n');
  const contacts = [...new Set(lines.map(l => l.contact))].join('\n');
  const points = value?.points.length ? `A reminder of what you get with us:\n${value.points.map(p => `• ${p}`).join('\n')}` : '';
  return [t.greeting, facts, points, t.requiredWording, `Questions? Contact us:\n${contacts}`, t.closing].filter(x => x.trim()).join('\n\n');
}
/** Standard PDF font: Western characters only. Throws on anything else rather than printing wrong characters. */
export async function noticePdf(n: { subject: string; body: string }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create(), font = await pdf.embedFont('Helvetica');
  const size = 11, lh = 16, margin = 56, width = 595, height = 842;
  const lines: string[] = [];
  for (const raw of `${n.subject}\n\n${n.body}`.split('\n')) {
    let cur = '';
    for (const w of raw.split(' ')) {
      const next = cur ? `${cur} ${w}` : w;
      if (cur && font.widthOfTextAtSize(next, size) > width - 2 * margin) { lines.push(cur); cur = w; } else cur = next;
    }
    lines.push(cur);
  }
  let page = pdf.addPage([width, height]), y = height - margin;
  for (const l of lines) {
    if (y < margin) { page = pdf.addPage([width, height]); y = height - margin; }
    page.drawText(l, { x: margin, y, size, font, color: rgb(0, 0, 0) });
    y -= lh;
  }
  return pdf.save();
}

async function template(c: Ctx, jurisdiction: string, kind: 'increase' | 'correction') {
  const [t] = await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, jurisdiction), eq(s.noticeTemplate.kind, kind))).orderBy(desc(s.noticeTemplate.version)).limit(1);
  if (!t) throw new WorkflowError('NOT_READY', `No ${kind} notice template for ${jurisdiction}`);
  return t;
}
async function noticeLine(c: Ctx, rec: Rec, eff: string): Promise<Line> {
  const org = await getOrg(c);
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec.unitId));
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  const f = (n: number) => formatMoney(n, org.currency, org.locale);
  const date = new Intl.DateTimeFormat(org.locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${eff}T00:00:00Z`));
  // The market line is only ever true: shown when today's price for new customers is above the tenant's new rent.
  const [type] = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.id, unit!.unitTypeId));
  const st = (await loadSettings(c)).forSite(rec.siteId);
  const marketLine = st.market_line && type?.streetRate && type.streetRate > rec.proposedRent ? `New customers currently pay ${f(type.streetRate)} per month for the same size of unit.` : null;
  return { unitLabel: `${unit!.label}, ${site!.name}`, currentRent: f(rec.currentRent), newRent: f(rec.proposedRent), effectiveDate: date, contact: `${site!.name}: ${site!.contact}`, marketLine };
}
/** Calendar days allowed between generating a letter and posting it. */
export const MAIL_SLACK_DAYS = 5;

/** Returns false when the item must wait or was invalidated. */
async function usable(c: Ctx, rec: Rec): Promise<LoadedLease | null> {
  const v = await revalidate(c, rec);
  if (v.ok) return v.lease;
  if (v.kind === 'invalid') await transition(c, rec, 'invalidated', { statusReason: v.reason });
  else await openTask(c, { kind: 'fresh_data', dedupeKey: `${v.reason}:${rec.siteId}:${localDate(c.now, 'UTC')}`, recommendationId: rec.id, detail: { reason: v.reason, siteId: rec.siteId } });
  return null;
}

/** Step 1: one queued notice per tenant per run, once every item for that tenant is decided and due. */
async function queueDue(c: Ctx): Promise<void> {
  await lockOrg(c.o, 'notices');
  const org = await getOrg(c);
  if (org.paused) return;
  const open = await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.status, ['pending_approval', 'approved', 'edited'])).orderBy(asc(s.recommendation.id));
  const groups = new Map<string, Rec[]>();
  for (const r of open) { const k = `${r.runId}:${r.tenantId}`; groups.set(k, [...(groups.get(k) ?? []), r]); }
  for (const [key, all] of groups) {
    if (all.some(r => r.status === 'pending_approval' || r.noticeId || !r.noticeScheduledAt || r.noticeScheduledAt > c.now)) continue;
    const earlier = (await c.o.tx.select().from(s.notice).where(and(eq(s.notice.runId, all[0]!.runId), eq(s.notice.tenantId, all[0]!.tenantId), eq(s.notice.kind, 'increase'))));
    if (earlier.some(n => n.status !== 'superseded')) {
      for (const r of all) await transition(c, r, 'invalidated', { statusReason: 'NOTICE_ALREADY_SENT_THIS_RUN' });
      continue;
    }
    const ready: { rec: Rec; l: LoadedLease }[] = [];
    let wait = false;
    for (const rec of all) {
      const l = await usable(c, rec);
      if (l) ready.push({ rec, l });
      else if ((await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, rec.id)))[0]!.status !== 'invalidated') wait = true;
    }
    if (wait || !ready.length) continue;
    const first = ready[0]!.rec;
    const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, first.tenantId));
    const sites = await c.o.tx.select().from(s.site).where(inArray(s.site.id, ready.map(x => x.rec.siteId)));
    const t = await template(c, sites[0]!.jurisdiction, 'increase');
    if (new Set(sites.map(x => x.jurisdiction)).size > 1) {
      for (const { rec } of ready) await transition(c, rec, 'invalidated', { statusReason: 'UNITS_IN_DIFFERENT_JURISDICTIONS' });
      continue;
    }
    const mail = !tenant!.email || sites.some(x => x.requiresMail);
    const batchKey = `increase:${key}:${earlier.length}`;
    const sty = await chooseStyle(c, ready.map(x => x.rec));
    const [n] = await c.o.tx.insert(s.notice).values({ orgId: c.o.orgId, runId: first.runId, siteId: first.siteId, tenantId: first.tenantId, templateId: t.id, kind: 'increase', batchKey, channel: mail ? 'mail' : 'email', subject: t.subject, body: '', status: mail ? 'awaiting_mail' : 'queued', ...sty, createdAt: c.now }).returning();
    for (const { rec } of ready) await c.o.tx.update(s.recommendation).set({ noticeId: n!.id }).where(eq(s.recommendation.id, rec.id));
    if (mail) {
      const lines: Line[] = [];
      for (const { rec, l } of ready) {
        const eff = await datesFor(c, l, addDays(l.siteToday, MAIL_SLACK_DAYS), sites.find(x => x.id === rec.siteId)!.noticeDays);
        if (eff === null) { await transition(c, rec, 'invalidated', { statusReason: 'SEASONAL_DEFER' }); continue; }
        await transition(c, rec, 'awaiting_mail_confirmation', { effectiveDate: eff });
        lines.push(await noticeLine(c, rec, eff));
      }
      await c.o.tx.update(s.notice).set({ body: renderNotice(t, lines, await styleExtras(c, sty.style)) }).where(eq(s.notice.id, n!.id));
      await openTask(c, { kind: 'mail_notice', noticeId: n!.id, dedupeKey: `mail:${n!.id}` });
    }
  }
}
/** The effective date, moved past high move-out months (D37). Null: it can't be moved enough, so the increase waits for a later plan. */
async function datesFor(c: Ctx, l: LoadedLease, noticeDate: string, noticeDays: number | null): Promise<string | null> {
  if (!noticeDays) throw new WorkflowError('NOT_READY', 'Notice period not confirmed');
  const ss = (await siteSeasons(c)).get(l.input.siteId);
  const a = ss ? seasonalDate({ ...ss, noticeDays }, l, noticeDate) : null;
  if (a?.kind === 'defer') return null;
  return a ? a.date : effectiveDate({ noticeDate, noticeDays, billingDay: l.input.billingDay!, align: l.settings.align_to_billing_date });
}

/**
 * Step 2: deliver. Claim, send outside the transaction, then record. The body and effective date are rebuilt at
 * every attempt, so a retry the next day always gives the full notice period.
 */
export async function sendDueNotices(db: RootDb, orgId: string, mailer: TenantMailer, now: Date): Promise<{ sent: number; failed: number }> {
  const scoped = <T>(fn: (c: Ctx) => Promise<T>) => withOrg(db, orgId, o => fn({ o, actor: SYSTEM, now }));
  await scoped(queueDue);
  const ids = await scoped(async c => (await c.o.tx.select().from(s.notice).where(eq(s.notice.status, 'queued')).orderBy(asc(s.notice.createdAt), asc(s.notice.id))).filter(n => !n.nextAttemptAt || n.nextAttemptAt <= now).map(n => n.id));
  const out = { sent: 0, failed: 0 };
  for (const id of ids) {
    const claim = await scoped(c => claimNotice(c, id));
    if (!claim) continue;
    let providerId: string | null = null, error = '';
    try { providerId = (await mailer.send(claim.message)).providerId; } catch (e) { error = e instanceof Error ? e.name : 'Error'; }
    await scoped(c => recordSend(c, id, claim.effective, providerId, error));
    if (providerId) out.sent++; else out.failed++;
  }
  return out;
}
async function claimNotice(c: Ctx, id: string) {
  await lockOrg(c.o, 'notices');
  const [n] = await c.o.tx.select().from(s.notice).where(and(eq(s.notice.id, id), eq(s.notice.status, 'queued')));
  if (!n || (n.nextAttemptAt && n.nextAttemptAt > c.now)) return null;
  const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, n.tenantId));
  const effective: Record<string, string> = {};
  let body = n.body, key = n.batchKey;
  if (n.kind === 'increase') {
    if ((await getOrg(c)).paused) return null;
    const recs = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.noticeId, id), inArray(s.recommendation.status, ['approved', 'edited'])));
    const lines: Line[] = [];
    let waiting = false;
    for (const r of recs) {
      const l = await usable(c, r);
      if (!l) { if ((await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, r.id)))[0]!.status !== 'invalidated') waiting = true; continue; }
      const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, r.siteId));
      const eff = await datesFor(c, l, l.siteToday, site!.noticeDays);
      if (eff === null) { await transition(c, r, 'invalidated', { statusReason: 'SEASONAL_DEFER' }); continue; }
      effective[r.id] = eff;
      lines.push(await noticeLine(c, r, effective[r.id]!));
    }
    if (waiting) return null;
    if (!lines.length) { await c.o.tx.update(s.notice).set({ status: 'superseded' }).where(eq(s.notice.id, id)); return null; }
    const [t] = await c.o.tx.select().from(s.noticeTemplate).where(eq(s.noticeTemplate.id, n.templateId));
    body = renderNotice(t!, lines, await styleExtras(c, n.style));
    key = `${n.batchKey}:${Object.values(effective).sort().join(',')}`;
  }
  if (!tenant!.email) { await c.o.tx.update(s.notice).set({ status: 'failed', lastError: 'NO_EMAIL' }).where(eq(s.notice.id, id)); return null; }
  const attempts = n.attempts + 1;
  await c.o.tx.update(s.notice).set({ body, attempts, nextAttemptAt: backoff(c.now, attempts) }).where(eq(s.notice.id, id));
  return { effective, message: { to: tenant!.email, subject: n.subject, body, idempotencyKey: key } };
}
async function recordSend(c: Ctx, id: string, effective: Record<string, string>, providerId: string | null, error: string): Promise<void> {
  const [n] = await c.o.tx.select().from(s.notice).where(eq(s.notice.id, id));
  const recs = Object.keys(effective).length ? await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.id, Object.keys(effective))) : [];
  if (providerId) {
    await c.o.tx.update(s.notice).set({ status: 'accepted', providerId, sentAt: c.now }).where(eq(s.notice.id, id));
    await log(c, 'notice.accepted', 'notice', id);
    for (const r of recs) {
      const set = { effectiveDate: effective[r.id]!, noticeSentAt: c.now };
      if (r.status === 'approved' || r.status === 'edited') await transition(c, r, 'notice_sent', set);
      // Changed while the email was in flight: the tenant now holds a notice, so act as if it had been sent first.
      else if (r.status === 'held') await c.o.tx.update(s.recommendation).set({ ...set, heldFrom: 'notice_sent' }).where(eq(s.recommendation.id, r.id));
      else await queueCorrection(c, r);
    }
  } else if (n!.attempts >= MAX_ATTEMPTS) {
    await c.o.tx.update(s.notice).set({ status: 'failed', lastError: error }).where(eq(s.notice.id, id));
    await log(c, 'alert.notice_failed', 'notice', id, undefined, { error });
    for (const r of recs) if (r.status === 'approved' || r.status === 'edited') await transition(c, r, 'notice_failed', { statusReason: 'DELIVERY_FAILED' });
  } else await c.o.tx.update(s.notice).set({ lastError: error }).where(eq(s.notice.id, id));
}

/** D18: a bounce, even a late one, stops the increase. */
export async function markBounced(c: Ctx, noticeId: string): Promise<void> {
  const [n] = await c.o.tx.update(s.notice).set({ status: 'bounced' }).where(and(eq(s.notice.id, noticeId), eq(s.notice.status, 'accepted'))).returning();
  if (!n) return;
  await log(c, 'alert.notice_bounced', 'notice', noticeId);
  if (n.kind === 'correction') { await openTask(c, { kind: 'mail_notice', noticeId, dedupeKey: `mail:${noticeId}` }); return; }
  for (const r of await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.noticeId, noticeId))) {
    if (r.status === 'notice_sent') await transition(c, r, 'notice_failed', { statusReason: 'BOUNCED' });
    else if (r.status === 'awaiting_manual_apply' || (r.status === 'held' && r.heldFrom !== 'approved')) await transition(c, r, 'invalidated', { statusReason: 'BOUNCED' });
    else if (r.status === 'applied') await log(c, 'alert.bounced_after_apply', 'recommendation', r.id);
  }
}

/** The notice period runs from the confirmed posting date. A late posting means a new letter, not a shorter notice. */
export async function confirmMailed(c: Ctx, noticeId: string, mailedOn: string): Promise<'confirmed' | 'reissue'> {
  await requireRole(c, 'manager');
  if ((await getOrg(c)).paused) throw new WorkflowError('PAUSED', 'The Revenue Manager is paused');
  const [n] = await c.o.tx.select().from(s.notice).where(and(eq(s.notice.id, noticeId), eq(s.notice.status, 'awaiting_mail')));
  if (!n) throw new WorkflowError('CONFLICT', 'This letter is not waiting to be mailed');
  const recs = await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.noticeId, noticeId), eq(s.recommendation.status, 'awaiting_mail_confirmation')));
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, n.siteId));
  if (mailedOn > localDate(c.now, site!.timeZone) || mailedOn < localDate(n.createdAt, site!.timeZone)) throw new WorkflowError('INVALID', 'The mailing date must be between the letter date and today');
  const sites = new Map((await c.o.tx.select().from(s.site)).map(x => [x.id, x]));
  const late = recs.some(r => addDays(mailedOn, sites.get(r.siteId)!.noticeDays!) > r.effectiveDate!);
  if (n.kind === 'increase' && (late || !recs.length)) {
    await c.o.tx.update(s.notice).set({ status: 'superseded' }).where(eq(s.notice.id, noticeId));
    for (const r of recs) await transition(c, r, 'approved', { noticeId: null, effectiveDate: null, noticeScheduledAt: c.now });
  } else {
    await c.o.tx.update(s.notice).set({ status: 'mailed', sentAt: c.now }).where(eq(s.notice.id, noticeId));
    for (const r of recs) await transition(c, r, 'notice_sent', { noticeSentAt: c.now });
  }
  await c.o.tx.update(s.manualTask).set({ status: 'done', doneBy: actorId(c.actor), doneAt: c.now }).where(eq(s.manualTask.dedupeKey, `mail:${noticeId}`));
  await log(c, 'notice.mailing_confirmed', 'notice', noticeId, undefined, { mailedOn, late });
  return late ? 'reissue' : 'confirmed';
}

export async function queueCorrection(c: Ctx, rec: Rec): Promise<void> {
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, rec.tenantId));
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec.unitId));
  const org = await getOrg(c), t = await template(c, site!.jurisdiction, 'correction');
  const body = [t.greeting, `The rent increase we told you about for ${unit!.label}, ${site!.name} will not go ahead. Your rent is ${formatMoney(rec.currentRent, org.currency, org.locale)} per month.`, t.requiredWording, `Questions? Contact us:\n${site!.contact}`, t.closing].filter(x => x.trim()).join('\n\n');
  const mail = !tenant!.email || site!.requiresMail;
  const [n] = await c.o.tx.insert(s.notice).values({ orgId: c.o.orgId, runId: rec.runId, siteId: rec.siteId, tenantId: rec.tenantId, templateId: t.id, kind: 'correction', batchKey: `correction:${rec.id}`, channel: mail ? 'mail' : 'email', subject: t.subject, body, status: mail ? 'awaiting_mail' : 'queued', createdAt: c.now }).onConflictDoNothing().returning();
  if (n && mail) await openTask(c, { kind: 'mail_notice', noticeId: n.id, dedupeKey: `mail:${n.id}` });
}

/**
 * Preview of a draft template with a real increase from the latest plan, in both styles.
 * Null when there is no increase to show yet. Nothing is saved or sent.
 */
export async function previewNotice(c: Ctx, draft: { greeting: string; closing: string; requiredWording: string }): Promise<{ plain: string; value: string; unit: string } | null> {
  await requireRole(c, 'viewer');
  const [rec] = await c.o.tx.select({ r: s.recommendation }).from(s.recommendation).innerJoin(s.run, eq(s.run.id, s.recommendation.runId)).orderBy(desc(s.run.createdAt), asc(s.recommendation.id)).limit(1);
  if (!rec) return null;
  const line = await noticeLine(c, rec.r, rec.r.effectiveDate ?? localDate(c.now, 'UTC'));
  if (!rec.r.effectiveDate) line.effectiveDate = '(set when the notice is sent)';
  return { unit: line.unitLabel, plain: renderNotice(draft, [line]), value: renderNotice(draft, [line], { points: (await valuePoints(c)).map(p => p.text) }) };
}
