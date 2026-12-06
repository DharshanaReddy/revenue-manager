import { createHmac, timingSafeEqual } from 'node:crypto';
import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import { addDays, analyzeOffers, areaOf, assignOffer, formatMoney, localDate, OFFER_CONFIG, OFFERS_VERSION, priceOffer, type OfferAnalysis } from '@stowly/core';
import { lockOrg, s, withOrg, type OfferChoice, type OfferStatus, type RootDb } from '@stowly/db';
import { actorId, getOrg, log, openTask, requireRole, transition, WorkflowError, type Actor, type Ctx, type Rec } from './base.ts';
import { backoff, MAX_ATTEMPTS, type TenantMailer } from './notices.ts';
import { loadSettings, updateSettings } from './setup.ts';

/**
 * Retention offers (D42). Off until the owner sets them up; only medium- and high-risk tenants whose increase
 * notice has gone out by email. Each eligible tenant is assigned to "offered" or "not offered" so the two
 * can be compared. The tenant accepts through a link; that makes a task. The original increase stands until
 * the owner confirms the prepayment was taken or the move arranged, and a confirmation letter goes out.
 */
export type Offer = typeof s.retentionOffer.$inferSelect;
export interface OfferLinks { baseUrl: string; secret: string }
const SYSTEM: Actor = { kind: 'system' };

// The link names the organization and offer and carries a keyed signature, so nothing secret is stored.
const sign = (secret: string, orgId: string, id: string) => createHmac('sha256', secret).update(`stowly-offer:${orgId}:${id}`).digest('base64url').slice(0, 32);
export const offerToken = (secret: string, orgId: string, id: string): string => `${orgId}.${id}.${sign(secret, orgId, id)}`;
export function readOfferToken(secret: string, token: string): { orgId: string; offerId: string } | null {
  const m = /^([0-9a-f-]{36})\.([0-9a-f-]{36})\.([A-Za-z0-9_-]{32})$/.exec(token);
  if (!m) return null;
  const want = Buffer.from(sign(secret, m[1]!, m[2]!)), got = Buffer.from(m[3]!);
  return timingSafeEqual(want, got) ? { orgId: m[1]!, offerId: m[2]! } : null;
}

const LIVE: OfferStatus[] = ['queued', 'sent', 'failed', 'accepted'];

/** Step 1: one row per eligible increase whose notice has gone out, assigned offered or not offered. */
export async function createOffers(c: Ctx): Promise<number> {
  await lockOrg(c.o, 'offers');
  if ((await getOrg(c)).paused) return 0;
  const st = await loadSettings(c);
  const recs = (await c.o.tx.select().from(s.recommendation).where(and(eq(s.recommendation.status, 'notice_sent'), inArray(s.recommendation.riskBand, [...OFFER_CONFIG.bands])))).filter(r => r.effectiveDate);
  if (!recs.length) return 0;
  const existing = await c.o.tx.select().from(s.retentionOffer);
  const have = new Set(existing.map(o => o.recommendationId));
  const org = await getOrg(c);
  let n = 0;
  for (const rec of recs.sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (have.has(rec.id)) continue;
    const set = st.forSite(rec.siteId);
    if (!set.offers_enabled) continue;
    const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
    const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, rec.tenantId));
    if (!tenant?.email) continue; // offers go by email only, with a link to accept
    const closesOn = addDays(rec.effectiveDate!, -OFFER_CONFIG.closeDaysBeforeEffective);
    if (addDays(localDate(c.now, site!.timeZone), OFFER_CONFIG.minOpenDays) > closesOn) continue;
    const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec.unitId));
    const types = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.siteId, rec.siteId));
    const mine = types.find(t => t.id === unit!.unitTypeId);
    let smallerVacant: { unitTypeId: string; label: string; area: number; streetRate: number | null }[] | null = null;
    if (set.offer_move_enabled) {
      const vacant = new Set((await c.o.tx.select().from(s.unit).where(and(eq(s.unit.siteId, rec.siteId), eq(s.unit.status, 'vacant')))).map(u => u.unitTypeId));
      smallerVacant = types.filter(t => vacant.has(t.id) && t.id !== mine?.id).flatMap(t => { const a = areaOf(t.label, t.area); return a === null ? [] : [{ unitTypeId: t.id, label: t.label, area: a, streetRate: t.streetRate }]; });
    }
    const options = priceOffer({
      currency: org.currency, priceFormat: set.price_format, currentRent: rec.currentRent, proposedRent: rec.proposedRent,
      prepayMonths: set.offer_prepay_months, prepayKeepPct: set.offer_prepay_keep_pct, smallerVacant, currentArea: mine ? areaOf(mine.label, mine.area) : null,
    });
    if (!options.length) continue;
    const stratum = `${rec.siteId}:${rec.riskBand}`;
    const peers = existing.filter(o => o.stratum === stratum && o.randomized);
    const group = assignOffer({ offered: peers.filter(o => o.group === 'offered').length, notOffered: peers.filter(o => o.group === 'not_offered').length }, rec.id);
    const [row] = await c.o.tx.insert(s.retentionOffer).values({
      orgId: c.o.orgId, recommendationId: rec.id, leaseId: rec.leaseId, tenantId: rec.tenantId, siteId: rec.siteId, runId: rec.runId,
      group, stratum, randomized: true, options, status: group === 'offered' ? 'queued' : 'not_offered', closesOn, version: OFFERS_VERSION, createdAt: c.now,
    }).returning();
    existing.push(row!);
    await log(c, `offer.${group}`, 'retention_offer', row!.id, undefined, { options: options.map(o => o.kind) });
    n++;
  }
  return n;
}

const longDate = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));

/** The offer email. Fixed wording from code; the operator's greeting and closing from their increase template. */
export function renderOfferEmail(t: { greeting: string; closing: string }, x: { unit: string; newRent: string; effective: string; closes: string; url: string; contact: string; options: { kind: OfferChoice['kind']; text: string }[] }): string {
  const opts = x.options.map((o, i) => `Option ${i + 1}: ${o.text}`).join('\n\n');
  return [
    t.greeting,
    `About your new rent for ${x.unit}: from ${x.effective} it will be ${x.newRent} per month, as in our letter. If it helps, we can offer you an alternative.`,
    opts,
    `To choose an option, use this link by ${x.closes}:\n${x.url}`,
    "If you don't choose an option, the new rent in our letter stands. Nothing changes until we confirm it to you in writing.",
    `Questions? Contact us:\n${x.contact}`,
    t.closing,
  ].filter(s0 => s0.trim()).join('\n\n');
}

export function optionText(o: OfferChoice, money: (n: number) => string): string {
  return o.kind === 'prepay'
    ? `pay ${o.months} months in advance (${money(o.upfront)} in total) and your new rent will be ${money(o.newRent)} per month instead.`
    : `move to a ${o.label} unit at ${money(o.newRent)} per month instead, if one is still free when we arrange the move.`;
}

/** Step 2: send queued offers. Claim, send outside the transaction, then record, like notices. */
export async function sendDueOffers(db: RootDb, orgId: string, mailer: TenantMailer, links: OfferLinks, now: Date): Promise<{ sent: number; failed: number }> {
  const scoped = <T>(fn: (c: Ctx) => Promise<T>) => withOrg(db, orgId, o => fn({ o, actor: SYSTEM, now }));
  await scoped(createOffers);
  await scoped(expireOffers);
  const ids = await scoped(async c => (await c.o.tx.select().from(s.retentionOffer).where(eq(s.retentionOffer.status, 'queued')).orderBy(asc(s.retentionOffer.createdAt), asc(s.retentionOffer.id))).filter(o => !o.nextAttemptAt || o.nextAttemptAt <= now).map(o => o.id));
  const out = { sent: 0, failed: 0 };
  for (const id of ids) {
    const claim = await scoped(c => claimOffer(c, id, links));
    if (!claim) continue;
    let providerId: string | null = null, error = '';
    try { providerId = (await mailer.send(claim)).providerId; } catch (e) { error = e instanceof Error ? e.name : 'Error'; }
    await scoped(async c => {
      const [o] = await c.o.tx.select().from(s.retentionOffer).where(eq(s.retentionOffer.id, id));
      if (providerId) { await c.o.tx.update(s.retentionOffer).set({ status: 'sent', providerId, sentAt: c.now }).where(eq(s.retentionOffer.id, id)); await log(c, 'offer.sent', 'retention_offer', id); }
      else if (o!.attempts >= MAX_ATTEMPTS) { await c.o.tx.update(s.retentionOffer).set({ status: 'failed', lastError: error }).where(eq(s.retentionOffer.id, id)); await log(c, 'alert.offer_failed', 'retention_offer', id, undefined, { error }); }
      else await c.o.tx.update(s.retentionOffer).set({ lastError: error }).where(eq(s.retentionOffer.id, id));
    });
    if (providerId) out.sent++; else out.failed++;
  }
  return out;
}

async function claimOffer(c: Ctx, id: string, links: OfferLinks) {
  await lockOrg(c.o, 'offers');
  const [o] = await c.o.tx.select().from(s.retentionOffer).where(and(eq(s.retentionOffer.id, id), eq(s.retentionOffer.status, 'queued')));
  if (!o || (o.nextAttemptAt && o.nextAttemptAt > c.now)) return null;
  const org = await getOrg(c);
  if (org.paused) return null;
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, o.recommendationId));
  if (rec!.status !== 'notice_sent') { await c.o.tx.update(s.retentionOffer).set({ status: 'withdrawn' }).where(eq(s.retentionOffer.id, id)); return null; }
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, o.siteId));
  if (localDate(c.now, site!.timeZone) > o.closesOn) { await c.o.tx.update(s.retentionOffer).set({ status: 'expired' }).where(eq(s.retentionOffer.id, id)); return null; }
  const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, o.tenantId));
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec!.unitId));
  const [t] = await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, site!.jurisdiction), eq(s.noticeTemplate.kind, 'increase'))).orderBy(desc(s.noticeTemplate.version)).limit(1);
  if (!tenant?.email || !t) { await c.o.tx.update(s.retentionOffer).set({ status: 'failed', lastError: !t ? 'NO_TEMPLATE' : 'NO_EMAIL' }).where(eq(s.retentionOffer.id, id)); return null; }
  const money = (n: number) => formatMoney(n, org.currency, org.locale);
  const body = renderOfferEmail(t, {
    unit: `${unit!.label}, ${site!.name}`, newRent: money(rec!.proposedRent), effective: longDate(rec!.effectiveDate!, org.locale), closes: longDate(o.closesOn, org.locale),
    url: `${links.baseUrl}/offer/${offerToken(links.secret, c.o.orgId, o.id)}`, contact: `${site!.name}: ${site!.contact}`,
    options: o.options.map(x => ({ kind: x.kind, text: optionText(x, money) })),
  });
  const attempts = o.attempts + 1;
  await c.o.tx.update(s.retentionOffer).set({ attempts, nextAttemptAt: backoff(c.now, attempts) }).where(eq(s.retentionOffer.id, id));
  return { to: tenant.email, subject: `An option for your new rent at ${site!.name}`, body, idempotencyKey: `offer:${o.id}` };
}

/** Closes offers past their date, and withdraws any whose increase stopped or already started. */
export async function expireOffers(c: Ctx): Promise<number> {
  const live = await c.o.tx.select().from(s.retentionOffer).where(inArray(s.retentionOffer.status, LIVE));
  if (!live.length) return 0;
  const recs = new Map((await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.id, live.map(o => o.recommendationId)))).map(r => [r.id, r]));
  const sites = new Map((await c.o.tx.select().from(s.site)).map(x => [x.id, x]));
  let n = 0;
  for (const o of live) {
    const gone = recs.get(o.recommendationId)!.status !== 'notice_sent';
    const late = o.status !== 'accepted' && localDate(c.now, sites.get(o.siteId)!.timeZone) > o.closesOn;
    if (!gone && !late) continue;
    await c.o.tx.update(s.retentionOffer).set({ status: gone ? 'withdrawn' : 'expired' }).where(and(eq(s.retentionOffer.id, o.id), eq(s.retentionOffer.status, o.status)));
    if (o.status === 'accepted') await c.o.tx.update(s.manualTask).set({ status: 'cancelled', doneAt: c.now }).where(and(eq(s.manualTask.dedupeKey, `offer:${o.id}`), eq(s.manualTask.status, 'open')));
    await log(c, gone ? 'offer.withdrawn' : 'offer.expired', 'retention_offer', o.id);
    n++;
  }
  return n;
}

export interface OfferView { status: OfferStatus; unit: string; site: string; newRent: number; effectiveDate: string; closesOn: string; options: OfferChoice[]; chosen: OfferChoice | null; currency: string; locale: string; open: boolean }
/** What the tenant's page shows. Amounts and their own unit only. */
export async function viewOffer(c: Ctx, offerId: string): Promise<OfferView | null> {
  const [o] = await c.o.tx.select().from(s.retentionOffer).where(eq(s.retentionOffer.id, offerId));
  if (!o || o.group !== 'offered') return null;
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, o.recommendationId));
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec!.unitId));
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, o.siteId));
  const org = await getOrg(c);
  const open = o.status === 'sent' && rec!.status === 'notice_sent' && localDate(c.now, site!.timeZone) <= o.closesOn;
  return { status: o.status, unit: unit!.label, site: site!.name, newRent: rec!.proposedRent, effectiveDate: rec!.effectiveDate!, closesOn: o.closesOn, options: o.options, chosen: o.chosen, currency: org.currency, locale: org.locale, open };
}

/** The tenant chose an option. Nothing changes yet: a task asks the owner to arrange it and confirm. */
export async function acceptOffer(c: Ctx, offerId: string, kind: OfferChoice['kind']): Promise<'accepted' | 'already' | 'closed'> {
  await lockOrg(c.o, 'offers');
  const v = await viewOffer(c, offerId);
  if (!v) return 'closed';
  if (v.status === 'accepted' || v.status === 'confirmed') return 'already';
  if (!v.open) return 'closed';
  const chosen = v.options.find(x => x.kind === kind);
  if (!chosen) return 'closed';
  const [o] = await c.o.tx.update(s.retentionOffer).set({ status: 'accepted', chosen, acceptedAt: c.now }).where(and(eq(s.retentionOffer.id, offerId), eq(s.retentionOffer.status, 'sent'))).returning();
  if (!o) return 'already';
  await openTask(c, { kind: 'offer', recommendationId: o.recommendationId, dedupeKey: `offer:${o.id}`, detail: { offerId: o.id, choice: chosen } });
  await log(c, 'offer.accepted', 'retention_offer', o.id, undefined, { kind });
  return 'accepted';
}

/**
 * Owner only. `happened`: the prepayment was taken or the move arranged. Then the smaller increase replaces the
 * original (prepay), or the increase is cancelled (move). Either way the tenant gets a letter saying what stands.
 */
export async function confirmOffer(c: Ctx, offerId: string, happened: boolean): Promise<void> {
  await requireRole(c, 'owner');
  await lockOrg(c.o, 'offers');
  const [o] = await c.o.tx.select().from(s.retentionOffer).where(and(eq(s.retentionOffer.id, offerId), eq(s.retentionOffer.status, 'accepted')));
  if (!o) throw new WorkflowError('CONFLICT', 'This offer is not waiting for you');
  const [rec] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, o.recommendationId));
  if (rec!.status !== 'notice_sent') throw new WorkflowError('CONFLICT', rec!.status === 'applied' ? 'The new rent has already started. Change it in your own system if you agreed something else.' : 'This increase is no longer going ahead');
  const org = await getOrg(c);
  const money = (n: number) => formatMoney(n, org.currency, org.locale);
  const ch = o.chosen!;
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec!.unitId));
  const date = longDate(rec!.effectiveDate!, org.locale);
  let text: string;
  if (!happened) text = `We didn't complete the option you chose, so the new rent in our earlier letter stands: ${money(rec!.proposedRent)} per month for ${unit!.label} from ${date}.`;
  else if (ch.kind === 'prepay') {
    if (ch.newRent < rec!.currentRent || ch.newRent >= rec!.proposedRent) throw new WorkflowError('INVALID', 'The offer no longer fits this increase');
    const delta = ch.newRent - rec!.currentRent;
    const [r] = await c.o.tx.update(s.recommendation).set({ proposedRent: ch.newRent, delta, deltaBp: Math.floor((delta * 10_000) / rec!.currentRent), editedFromRent: rec!.proposedRent })
      .where(and(eq(s.recommendation.id, rec!.id), eq(s.recommendation.status, 'notice_sent'))).returning();
    if (!r) throw new WorkflowError('CONFLICT', 'This recommendation was changed by someone else');
    await log(c, 'recommendation.offer_terms', 'recommendation', rec!.id, { proposedRent: rec!.proposedRent }, { proposedRent: ch.newRent, offerId });
    text = `Thank you for paying ${ch.months} months in advance. Your new rent for ${unit!.label} will be ${money(ch.newRent)} per month from ${date}, instead of ${money(rec!.proposedRent)} as in our earlier letter.`;
  } else {
    await transition(c, rec as Rec, 'invalidated', { statusReason: 'MOVED_TO_SMALLER_UNIT' });
    text = `As agreed, you are moving to a ${ch.label} unit at ${money(ch.newRent)} per month. The rent increase for ${unit!.label} that we wrote to you about will not go ahead.`;
  }
  const letterId = await queueOfferLetter(c, rec as Rec, text, offerId);
  await c.o.tx.update(s.retentionOffer).set({ status: happened ? 'confirmed' : 'not_taken', decidedBy: actorId(c.actor), decidedAt: c.now, letterId }).where(eq(s.retentionOffer.id, offerId));
  await c.o.tx.update(s.manualTask).set({ status: 'done', doneBy: actorId(c.actor), doneAt: c.now }).where(eq(s.manualTask.dedupeKey, `offer:${offerId}`));
  await log(c, happened ? 'offer.confirmed' : 'offer.not_taken', 'retention_offer', offerId, undefined, { kind: ch.kind });
}

/** The confirmation letter uses the operator's correction template (greeting, required wording, closing). */
async function queueOfferLetter(c: Ctx, rec: Rec, text: string, offerId: string): Promise<string | null> {
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  const [tenant] = await c.o.tx.select().from(s.tenant).where(eq(s.tenant.id, rec.tenantId));
  const [t] = await c.o.tx.select().from(s.noticeTemplate).where(and(eq(s.noticeTemplate.jurisdiction, site!.jurisdiction), eq(s.noticeTemplate.kind, 'correction'))).orderBy(desc(s.noticeTemplate.version)).limit(1);
  if (!t) throw new WorkflowError('NOT_READY', `No correction letter template for ${site!.jurisdiction}`);
  const body = [t.greeting, text, t.requiredWording, `Questions? Contact us:\n${site!.contact}`, t.closing].filter(x => x.trim()).join('\n\n');
  const mail = !tenant!.email || site!.requiresMail;
  const [n] = await c.o.tx.insert(s.notice).values({ orgId: c.o.orgId, runId: rec.runId, siteId: rec.siteId, tenantId: rec.tenantId, templateId: t.id, kind: 'offer_confirmation', batchKey: `offer:${offerId}`, channel: mail ? 'mail' : 'email', subject: t.subject, body, status: mail ? 'awaiting_mail' : 'queued', createdAt: c.now }).onConflictDoNothing().returning();
  if (n && mail) await openTask(c, { kind: 'mail_notice', noticeId: n.id, dedupeKey: `mail:${n.id}` });
  return n?.id ?? null;
}

export interface OfferSummary { counts: Record<OfferStatus, number>; groups: { offered: number; notOffered: number }; analysis: OfferAnalysis }
/** Counts by status, and move-outs within 90 days for offered against not offered. */
export async function offerResults(c: Ctx): Promise<OfferSummary> {
  await requireRole(c, 'viewer');
  const rows = await c.o.tx.select().from(s.retentionOffer);
  const counts = Object.fromEntries((['not_offered', 'queued', 'sent', 'failed', 'accepted', 'confirmed', 'not_taken', 'expired', 'withdrawn'] as OfferStatus[]).map(k => [k, rows.filter(r => r.status === k).length])) as Record<OfferStatus, number>;
  const outs = rows.length ? await c.o.tx.select().from(s.outcome).where(eq(s.outcome.checkpoint, 90)) : [];
  const done = rows.filter(r => r.randomized).flatMap(r => {
    const x = outs.find(y => y.runId === r.runId && y.leaseId === r.leaseId);
    return x ? [{ group: r.group, movedOut: !x.stillTenant }] : [];
  });
  return { counts, groups: { offered: rows.filter(r => r.group === 'offered').length, notOffered: rows.filter(r => r.group === 'not_offered').length }, analysis: analyzeOffers(done) };
}

/** Owner only. Terms are validated by the settings schema; prepay needs both months and share. */
export async function setOfferSettings(c: Ctx, x: { enabled: boolean; prepayMonths: number | null; prepayKeepPct: number | null; moveEnabled: boolean }): Promise<void> {
  if ((x.prepayMonths === null) !== (x.prepayKeepPct === null)) throw new WorkflowError('INVALID', 'Set both the months to prepay and the share of the increase they still pay, or neither');
  if (x.enabled && !x.moveEnabled && x.prepayMonths === null) throw new WorkflowError('INVALID', 'Choose the prepay terms or allow moves to a smaller size');
  await updateSettings(c, { offers_enabled: x.enabled, offer_prepay_months: x.prepayMonths, offer_prepay_keep_pct: x.prepayKeepPct, offer_move_enabled: x.moveEnabled });
}
