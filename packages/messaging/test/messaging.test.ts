import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { noLlm } from '@stowly/assistant';
import { MockConnector, type LeaseRow } from '@stowly/connectors';
import { chat, openTestDb, s, withOrg, type RootDb } from '@stowly/db';
import * as W from '@stowly/workflows';
import { actOnLink, confirmLink, createSignedLink, peekSignedLink, planMessage, queueForApprovers, queuePlanReady, queueWeeklyReport, scanAlerts, startLink, type Deps } from '@stowly/conversation';
import { deliverDue, EmailChannel, FakeEmail, FakeSms, FakeWhatsApp, isQuiet, MAX_SMS, quietEnds, renderSms, renderWhatsApp, SmsChannel, stripReply, WhatsAppChannel, type DeliverDeps, type Transcriber } from '../src/index.ts';

const START = new Date('2026-06-15T10:00:00Z'); // 11:00 in London
const T = { jurisdiction: 'GB', subject: 'Your rent', greeting: 'Hello', closing: 'Thanks', requiredWording: '' };
const PHONE = '+447700900001', BASE = 'https://app.example.test';
let db: RootDb, close: () => Promise<void>, org: string, now: Date, wa: FakeWhatsApp, mail: FakeEmail, waCh: WhatsAppChannel, emCh: EmailChannel;
const lease = (i: number): LeaseRow => ({ siteId: 'A', leaseId: `L${i}`, unitId: `${200 + i}`, tenantId: `T${i}`, tenantName: `Priya Example${i}`, email: `t${i}@example.test`, postalAddress: 'x', moveInDate: '2022-01-01', moveOutDate: null, currentRent: 9500 + i * 100, billingDay: 1, status: 'active', onPromo: false, promoEndDate: null, delinquent: false, latePaymentLast6m: false });

beforeEach(async () => {
  ({ db, close } = await openTestDb());
  now = START; wa = new FakeWhatsApp(); mail = new FakeEmail();
  waCh = new WhatsAppChannel(wa, BASE); emCh = new EmailChannel(mail, { from: 'robin@mail.example.test', replyDomain: 'reply.example.test', baseUrl: BASE });
  await db.insert(s.appUser).values([{ id: 'owner', email: 'owner@example.test', emailVerified: true }, { id: 'manager', email: 'manager@example.test', emailVerified: true }, { id: 'viewer', email: 'viewer@example.test', emailVerified: true }]);
  org = await W.createOrganization(db, { name: 'Demo', currency: 'GBP', locale: 'en-GB', ownerUserId: 'owner' });
  await db.update(s.organization).set({ featureEnabled: true });
  await withOrg(db, org, async o => {
    const c: W.Ctx = { o, actor: { kind: 'user', userId: 'owner' }, now: START };
    await W.addMember(c, 'manager', 'manager'); await W.addMember(c, 'viewer', 'viewer');
    const site = await W.createSite(c, { externalId: 'A', name: 'Site A', address: 'x', timeZone: 'Europe/London', jurisdiction: 'GB', contact: 'c' });
    const leases = [0, 1, 2, 3].map(lease);
    await W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 12900, area: null }], units: leases.map(l => ({ siteId: 'A', unitId: l.unitId, label: `Unit ${l.unitId} (10×10)`, unitType: '10×10', status: 'occupied' as const })), leases, dataAsOf: START });
    await W.confirmNoticePeriod(c, site, 30, true);
    await W.saveTemplate(c, { ...T, kind: 'increase' }); await W.saveTemplate(c, { ...T, kind: 'correction' });
    await W.updateSettings(c, { enabled: true, holdout_pct: 0 });
    await W.changeMode(c, 'approve_all');
    await W.startRun(c, 'manual', { seed: 'x' });
  });
});
afterEach(async () => { await close?.(); close = async () => undefined; });
const deps = (): Deps => ({ db, llm: noLlm, connector: new MockConnector({ sites: [], types: [], units: [], leases: [], history: [] }), now: () => now });
const ddeps = (): DeliverDeps => ({ db, now: () => now, whatsapp: waCh, email: emCh });
const statuses = () => withOrg(db, org, async o => (await o.tx.select().from(s.recommendation)).map(r => r.status).sort());
const asOwner = <T>(fn: (c: W.Ctx) => Promise<T>) => withOrg(db, org, o => fn({ o, actor: { kind: 'system' }, now }));
async function linkWhatsApp(user = 'owner', phone = PHONE) {
  const code = await startLink(db, { orgId: org, userId: user, now }, 'whatsapp', phone);
  expect(await confirmLink(db, { channel: 'whatsapp', address: phone, orgId: org, userId: user, code, now })).toBe(true);
}
let seq = 0;
const send = (text: string, opts: { from?: string; button?: string; id?: string } = {}) => {
  const d = wa.inbound([{ id: opts.id ?? `w${seq++}`, from: opts.from ?? PHONE, text: opts.button ? undefined : text, button: opts.button }]);
  return waCh.receive(deps(), d.raw, d.headers);
};

describe('WhatsApp', () => {
  it('rejects a bad signature without reading the message', async () => {
    const d = wa.inbound([{ from: PHONE, text: 'approve all' }]);
    expect(await waCh.receive(deps(), d.raw, { 'x-signature-256': 'sha256=' + '0'.repeat(64) })).toEqual({ status: 401, handled: 0 });
    expect(await waCh.receive(deps(), d.raw.replace('approve all', 'approve ALL'), d.headers)).toEqual({ status: 401, handled: 0 });
    expect(wa.sent).toEqual([]);
  });
  it('an unlinked number gets the generic reply and no data', async () => {
    await send('approve all');
    expect(wa.sent).toHaveLength(1);
    expect(wa.sent[0]).toMatchObject({ kind: 'text', to: PHONE });
    expect((wa.sent[0] as { body: string }).body).toMatch(/can't help with that/);
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
  });
  it('approve by reply buttons, and a duplicate delivery runs once', async () => {
    await linkWhatsApp();
    await send('approve all');
    const card = wa.sent.at(-1)!;
    expect(card).toMatchObject({ kind: 'buttons', buttons: [{ id: 'YES', title: 'Confirm' }, { id: 'NO', title: 'Cancel' }] });
    expect((card as { body: string }).body).toMatch(/^Checking your plan \(4 increases\) ✓\n\*Approve 4 increases/);
    const r = await send('', { button: 'YES', id: 'dup-1' });
    expect(r.handled).toBe(1);
    expect(await statuses()).toEqual(Array(4).fill('approved'));
    const before = wa.sent.length;
    expect(await send('', { button: 'YES', id: 'dup-1' })).toEqual({ status: 200, handled: 0 });
    expect(wa.sent.length).toBe(before);
  });
  it('renders within platform limits', () => {
    const out = renderWhatsApp([{ type: 'card', title: 'x', lines: [], state: 'open', buttons: [1, 2, 3, 4].map(i => ({ label: `A very long button label ${i}`, payload: `P${i}` })) }], PHONE, BASE);
    expect(out).toHaveLength(1);
    const b = out[0] as { buttons: { title: string }[] };
    expect(b.buttons).toHaveLength(3);
    for (const x of b.buttons) expect(x.title.length).toBeLessThanOrEqual(20);
  });
});

describe('email', () => {
  it('strips quoted history and signatures', () => {
    expect(stripReply('approve all\n\nOn Mon, 15 Jun 2026 at 11:00, Robin <robin@x.test> wrote:\n> I found 4 tenants\n> approve?')).toBe('approve all');
    expect(stripReply('Approve all\nOn Mon, 15 Jun 2026 at 11:00, Robin\n<robin@x.test> wrote:\n> old')).toBe('Approve all');
    expect(stripReply('skip 214\n-- \nJo Bloggs\nDirector')).toBe('skip 214');
    expect(stripReply('yes\n\nSent from my iPhone')).toBe('yes');
    expect(stripReply('stop\r\n\r\n-----Original Message-----\r\nFrom: Robin')).toBe('stop');
    expect(stripReply('approve 214\n\nFrom: Robin <robin@x.test>\nSent: Monday\nTo: me')).toBe('approve 214');
    expect(stripReply('> quoted only\nnot now')).toBe('not now');
  });
  async function replyAddress() {
    await emCh.send({ db, now: () => now }, { userId: 'owner', orgId: org, address: 'owner@example.test' }, 'Plan', [{ type: 'text', text: 'hi' }]);
    return mail.sent.at(-1)!.replyTo;
  }
  it('a reply to the signed address from the verified sender works, and quotes are ignored', async () => {
    const to = await replyAddress();
    expect(to).toMatch(/^reply\+[a-z2-7]{26}@reply\.example\.test$/);
    expect((await emCh.receive(deps(), { messageId: 'e1', from: 'Owner <OWNER@example.test>', to: [to], subject: 'Plan', text: 'approve all\n\nOn Mon, Robin wrote:\n> STOP' })).status).toBe('ok');
    const reply = mail.sent.at(-1)!;
    expect(reply.subject).toBe('Re: Plan');
    expect(reply.text).toMatch(/Approve 4 increases/);
    expect(reply.html).toMatch(/href="https:\/\/app\.example\.test\/l\/[a-z2-7]{26}"/);
    expect((await emCh.receive(deps(), { messageId: 'e2', from: 'owner@example.test', to: [to], subject: 'Re: Plan', text: 'YES' })).status).toBe('ok');
    expect(await statuses()).toEqual(Array(4).fill('approved'));
    expect((await emCh.receive(deps(), { messageId: 'e2', from: 'owner@example.test', to: [to], subject: 'Re: Plan', text: 'YES' })).status).toBe('duplicate');
  });
  it('a forged sender or a made-up reply address is refused, silently', async () => {
    const to = await replyAddress(), sent = mail.sent.length;
    expect((await emCh.receive(deps(), { messageId: 'f1', from: 'manager@example.test', to: [to], subject: 'x', text: 'approve all' })).status).toBe('refused');
    expect((await emCh.receive(deps(), { messageId: 'f2', from: 'owner@example.test', to: ['reply+aaaaaaaaaaaaaaaaaaaaaaaaaa@reply.example.test'], subject: 'x', text: 'approve all' })).status).toBe('refused');
    expect((await emCh.receive(deps(), { messageId: 'f3', from: 'owner@example.test', to: ['robin@mail.example.test'], subject: 'x', text: 'approve all' })).status).toBe('refused');
    expect(mail.sent.length).toBe(sent);
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
  });
  it('escapes everything in HTML', async () => {
    await emCh.send({ db, now: () => now }, { userId: 'owner', orgId: org, address: 'owner@example.test' }, 'x', [{ type: 'text', text: '<script>alert(1)</script>' }]);
    expect(mail.sent.at(-1)!.html).not.toMatch(/<script>/);
  });
});

describe('signed links', () => {
  it('opening a link does nothing; using it runs the same confirm flow, once', async () => {
    const t = await createSignedLink(db, { userId: 'owner', orgId: org, payload: 'APPROVE ALL', now });
    expect(await peekSignedLink(db, t, now)).toMatchObject({ userId: 'owner', payload: 'APPROVE ALL' });
    expect(await peekSignedLink(db, t, now)).not.toBeNull();
    const r = (await actOnLink(deps(), t))!;
    expect(r.outcome.text).toMatch(/Approve 4 increases/);
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
    expect(await actOnLink(deps(), t)).toBeNull();
    expect(await actOnLink(deps(), r.links.YES!)).not.toBeNull();
    expect(await statuses()).toEqual(Array(4).fill('approved'));
    expect(await actOnLink(deps(), r.links.NO!)).not.toBeNull(); // still single-use and harmless: nothing left to cancel
  });
  it('expires, and still checks the role of the link\'s user', async () => {
    const t = await createSignedLink(db, { userId: 'owner', orgId: org, payload: 'APPROVE ALL', now, ttlMs: 60_000 });
    now = new Date(START.getTime() + 61_000);
    expect(await actOnLink(deps(), t)).toBeNull();
    const v = await createSignedLink(db, { userId: 'viewer', orgId: org, payload: 'APPROVE ALL', now });
    expect((await actOnLink(deps(), v))!.outcome.text).toMatch(/Only an owner or manager/);
    expect(await peekSignedLink(db, 'not-a-token', now)).toBeNull();
  });
});

describe('proactive messages', () => {
  const rows = () => asOwner(c => c.o.tx.select().from(chat.proactiveMessage));
  const runId = () => asOwner(async c => (await c.o.tx.select().from(s.run))[0]!.id);
  it('plan ready: queued once per approver, built from stored numbers', async () => {
    const id = await runId();
    expect(await asOwner(c => queuePlanReady(c, id))).toBe(2);
    expect(await asOwner(c => queuePlanReady(c, id))).toBe(0);
    expect((await rows()).map(r => `${r.kind}:${r.userId}`).sort()).toEqual(['plan_ready:manager', 'plan_ready:owner', 'reminder:manager', 'reminder:owner']);
    const r = await deliverDue(ddeps());
    expect(r).toMatchObject({ sent: 2, deferred: 0 });
    const m = mail.sent.find(x => x.to === 'owner@example.test')!;
    expect(m.subject).toBe('A new pricing plan is ready');
    expect(m.text).toMatch(/I've found 4 tenants paying below market across 1 site\. Raising them within your 10% limit adds about £[\d.,]+\/month \(likely range £[\d.,]+–£[\d.,]+\)/);
    const thread = await asOwner(c => c.o.tx.select().from(chat.chatMessage));
    expect(thread.filter(t => t.role === 'ai' && t.channel === 'email')).toHaveLength(2);
  });
  it('WhatsApp outside the 24-hour window uses the approved template; inside it, the full message', async () => {
    await linkWhatsApp();
    const id = await runId();
    await asOwner(c => queuePlanReady(c, id));
    await deliverDue(ddeps());
    const t = wa.sent.find(x => x.to === PHONE)!;
    expect(t).toMatchObject({ kind: 'template', template: 'plan_ready', name: 'stowly_plan_ready' });
    expect((t as { params: string[] }).params).toHaveLength(6);
    await send('hello');
    now = new Date(START.getTime() + 86_400_000 + 3_600_000);
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'a1', parts: [{ type: 'text', text: 'Unit 201 failed' }], templateParams: ['Unit 201'] }));
    wa.sent.length = 0;
    await deliverDue(ddeps());
    expect(wa.sent.find(x => x.to === PHONE)).toMatchObject({ kind: 'template', template: 'alert' }); // window closed again after 24h
    await send('ok');
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'a2', parts: [{ type: 'text', text: 'Unit 202 failed' }], templateParams: ['Unit 202'] }));
    wa.sent.length = 0;
    await deliverDue(ddeps());
    expect(wa.sent.find(x => x.to === PHONE)).toMatchObject({ kind: 'text', body: 'Unit 202 failed' });
  });
  it('quiet hours postpone to the morning, in the owner\'s time zone', async () => {
    now = new Date('2026-06-15T21:30:00Z'); // 22:30 in London
    expect(isQuiet(now, { timeZone: 'Europe/London', quietStart: 1260, quietEnd: 480 })).toBe(true);
    expect(quietEnds(now, { timeZone: 'Europe/London', quietEnd: 480 }).toISOString()).toBe('2026-06-16T07:00:00.000Z');
    expect(isQuiet(new Date('2026-06-15T21:30:00Z'), { timeZone: 'America/New_York', quietStart: 1260, quietEnd: 480 })).toBe(false);
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'q', parts: [{ type: 'text', text: 'x' }], templateParams: ['x'] }));
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 0, deferred: 2 });
    now = new Date('2026-06-16T07:00:00Z');
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 2 });
  });
  it('one non-urgent message a day, batched; urgent ones are not held back', async () => {
    const q = (key: string, urgent = false) => asOwner(c => queueForApprovers(c, { kind: 'alert', urgent, key, parts: [{ type: 'text', text: key }], templateParams: [key] }));
    await q('first'); await q('second');
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 4 });
    const owner = mail.sent.filter(m => m.to === 'owner@example.test');
    expect(owner).toHaveLength(1);
    expect(owner[0]!.text).toMatch(/first[\s\S]*second/);
    expect(owner[0]!.subject).toBe('Something needs a look (+1 more)');
    now = new Date(START.getTime() + 3_600_000);
    await q('third'); await q('urgent', true);
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 2, deferred: 2 });
    const third = (await rows()).filter(r => r.dedupeKey.startsWith('third'));
    expect(third.every(r => r.status === 'queued' && r.dueAt.toISOString() === '2026-06-16T07:00:00.000Z')).toBe(true);
  });
  it('a reminder is dropped if nothing is still waiting', async () => {
    const id = await runId();
    await asOwner(c => queuePlanReady(c, id));
    await deliverDue(ddeps());
    await withOrg(db, org, async o => W.approve({ o, actor: { kind: 'user', userId: 'owner' }, now }, (await o.tx.select().from(s.recommendation)).map(r => r.id)));
    now = new Date(START.getTime() + 4 * 86_400_000);
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 0, cancelled: 2 });
  });
  it('a failed send is retried, then given up', async () => {
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'f', parts: [{ type: 'text', text: 'x' }], templateParams: ['x'] }));
    mail.failNext = 100;
    for (let i = 0; i < 5; i++) { await deliverDue(ddeps()); now = new Date(now.getTime() + 3_600_000); }
    expect((await rows()).map(r => r.status)).toEqual(['failed', 'failed']);
  });
  it('alerts are found once each, with unit numbers and no tenant names', async () => {
    now = new Date(START.getTime() + 8 * 86_400_000); // data now stale
    expect(await asOwner(c => scanAlerts(c))).toBe(2);
    expect(await asOwner(c => scanAlerts(c))).toBe(0);
    const r = await rows();
    expect(JSON.stringify(r)).not.toMatch(/Priya/);
    expect(r[0]!.parts).toMatchObject([{ type: 'text', text: expect.stringMatching(/Site A's data was last updated on 2026-06-15/) }, { type: 'link' }]);
  });
  it('weekly report: once a week, headline numbers and a link to the full report', async () => {
    expect(await asOwner(c => queueWeeklyReport(c))).toBe(2);
    expect(await asOwner(c => queueWeeklyReport(c))).toBe(0);
    await deliverDue(ddeps());
    const m = mail.sent.find(x => x.to === 'owner@example.test')!;
    expect(m.subject).toBe('Your weekly report');
    expect(m.text).toMatch(/Earning \+£0\/month from applied increases[\s\S]*4 waiting for you[\s\S]*Proven lift: not enough data yet\.[\s\S]*Full report: https:\/\/app\.example\.test\/report/);
  });
  it('the plan message says which increases were held for a high move-out month, and why', async () => {
    const runId = await asOwner(async c => {
      await c.o.tx.update(s.lease).set({ billingDay: 20 }).where(eq(s.lease.externalId, 'L0'));
      await c.o.tx.update(s.lease).set({ billingDay: 20 }).where(eq(s.lease.externalId, 'L1'));
      await W.updateSettings({ ...c, actor: { kind: 'user', userId: 'owner' } }, { blackout_months: [8], seasonal_max_delay_days: 20 });
      return (await W.startRun({ ...c, actor: { kind: 'user', userId: 'owner' } }, 'manual', { seed: 'x' })).runId;
    });
    const m = await asOwner(c => planMessage(c, runId));
    expect(m!.parts.map(p => (p.type === 'text' ? p.text : '')).join(' ')).toContain("I've held 2 increases until after August; you asked me to avoid August at Site A.");
  });
  it('people who left the organization get nothing', async () => {
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'x', parts: [{ type: 'text', text: 'x' }], templateParams: ['x'] }));
    await asOwner(c => c.o.tx.delete(s.membership).where(eq(s.membership.userId, 'manager')));
    expect(await deliverDue(ddeps())).toMatchObject({ sent: 1, cancelled: 1 });
  });
});

describe('SMS', () => {
  let sms: FakeSms, ch: SmsChannel;
  beforeEach(() => { sms = new FakeSms(); ch = new SmsChannel(sms, BASE); });
  const text = (body: string, opts: { from?: string; id?: string } = {}) => { const d = sms.inbound([{ id: opts.id ?? `s${seq++}`, from: opts.from ?? PHONE, text: body }]); return ch.receive(deps(), d.raw, d.headers); };
  async function linkSms() {
    const code = await startLink(db, { orgId: org, userId: 'owner', now }, 'sms', PHONE);
    expect(await confirmLink(db, { channel: 'sms', address: PHONE, orgId: org, userId: 'owner', code, now })).toBe(true);
  }
  it('rejects a bad signature; an unknown number gets no reply at all', async () => {
    const d = sms.inbound([{ from: PHONE, text: 'approve all' }]);
    expect(await ch.receive(deps(), d.raw, { 'x-signature-256': 'sha256=' + '0'.repeat(64) })).toEqual({ status: 401, handled: 0 });
    await text('approve all');
    expect(sms.sent).toEqual([]);
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
  });
  it('approves with the same confirmation as other channels, replying with words to text back', async () => {
    await linkSms();
    await text('approve all');
    const body = sms.sent.at(-1)!.body;
    expect(body).toMatch(/Approve 4 increases[\s\S]*Reply YES to confirm\. This expires in 30 minutes\.$/);
    expect(body.match(/Reply/g)).toHaveLength(1);
    expect(renderSms([{ type: 'card', title: 'Plan', lines: [], state: 'open', buttons: [{ label: 'Approve', payload: 'APPROVE ALL' }, { label: 'Details', payload: 'DETAILS' }, { label: 'Later', payload: 'NOT NOW' }] }], BASE)).toBe('Plan\n\nReply APPROVE ALL, DETAILS or NOT NOW.');
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
    await text('YES');
    expect(await statuses()).toEqual(Array(4).fill('approved'));
  });
  it('STOP only stops texts (the number is unlinked) and never pauses pricing; PAUSE pauses', async () => {
    await linkSms();
    await text('STOP');
    expect(sms.sent).toEqual([]);
    expect((await db.select().from(chat.channelIdentity))[0]!.verifiedAt).toBeNull();
    expect((await asOwner(c => W.getOrg(c))).paused).toBe(false);
    await text('approve all');
    expect(sms.sent).toEqual([]);
    await linkSms();
    await text('pause');
    expect((await asOwner(c => W.getOrg(c))).paused).toBe(true);
    expect(sms.sent.at(-1)!.body).not.toMatch(/\bSTOP\b/);
  });
  it('proactive messages go by text when the owner chooses it, and fit a few SMS parts', async () => {
    await linkSms();
    await asOwner(c => c.o.tx.insert(chat.ownerPreference).values({ orgId: org, userId: 'owner', channel: 'sms', timeZone: 'Europe/London' }));
    await asOwner(c => queueForApprovers(c, { kind: 'alert', urgent: true, key: 'x', parts: [{ type: 'text', text: 'Unit 201 failed' }], templateParams: ['Unit 201'] }));
    await deliverDue({ ...ddeps(), sms: ch });
    expect(sms.sent).toEqual([{ to: PHONE, body: 'Unit 201 failed' }]);
    const thread = await asOwner(c => c.o.tx.select().from(chat.chatMessage));
    expect(thread.some(m => m.channel === 'sms' && m.role === 'ai')).toBe(true);
    const long = renderSms([{ type: 'text', text: 'x'.repeat(2000) }], BASE);
    expect(long.length).toBeLessThanOrEqual(MAX_SMS);
    expect(long).toMatch(/More: https:\/\/app\.example\.test\/chat$/);
  });
});

describe('WhatsApp voice notes', () => {
  const heard: string[] = [];
  const transcriber: Transcriber = { async transcribe(a) { const t = new TextDecoder().decode(a); heard.push(t); if (t === 'boom') throw new Error('down'); return { text: t }; } };
  const voice = (ch: WhatsAppChannel, words: string, seconds = 5, from = PHONE) => {
    const id = `m${seq++}`;
    wa.audio.set(id, new TextEncoder().encode(words));
    const d = wa.inbound([{ id: `v${seq++}`, from, audio: { mediaId: id, mimeType: 'audio/ogg', seconds } }]);
    return ch.receive(deps(), d.raw, d.headers);
  };
  it('without a transcriber, a linked owner is asked to type; nothing is transcribed', async () => {
    await linkWhatsApp();
    await voice(waCh, 'approve all');
    expect(wa.sent.at(-1)).toMatchObject({ kind: 'text', body: "I can't listen to voice notes yet. Please type your message." });
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
  });
  it('a transcript goes through the same parser and still needs YES; the owner sees what was heard', async () => {
    await linkWhatsApp();
    const ch = new WhatsAppChannel(wa, BASE, transcriber);
    await voice(ch, 'approve all');
    const card = wa.sent.at(-1)!;
    expect(card).toMatchObject({ kind: 'buttons' });
    expect((card as { body: string }).body).toContain('_I heard: "approve all"_');
    expect((card as { body: string }).body).toContain('*Approve 4 increases');
    expect(await statuses()).toEqual(Array(4).fill('pending_approval'));
    await send('', { button: 'YES' });
    expect(await statuses()).toEqual(Array(4).fill('approved'));
  });
  it('refuses long notes, survives a failed transcription, and says nothing to unknown numbers', async () => {
    await linkWhatsApp();
    const ch = new WhatsAppChannel(wa, BASE, transcriber);
    heard.length = 0;
    await voice(ch, 'approve all', 600);
    expect(heard).toEqual([]);
    expect((wa.sent.at(-1) as { body: string }).body).toMatch(/over 2 minutes/);
    await voice(ch, 'boom');
    expect((wa.sent.at(-1) as { body: string }).body).toMatch(/couldn't make out that voice note/);
    const before = wa.sent.length;
    await voice(new WhatsAppChannel(wa, BASE), 'hi', 5, '+447700900999');
    expect(wa.sent.length).toBe(before);
  });
});
