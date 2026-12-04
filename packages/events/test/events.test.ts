import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import type { LeaseRow } from '@stowly/connectors';
import { chat, ev, openTestDb, s, withOrg, type RootDb } from '@stowly/db';
import * as W from '@stowly/workflows';
import { checkWebhookUrl, decrypt, deliverEvents, emit, encrypt, isPrivateAddress, MAX_ATTEMPTS, parseInbound, sign, verify } from '../src/index.ts';

const START = new Date('2026-06-15T10:00:00Z');
const SEND = new Date('2026-06-16T08:30:00Z');
const MASTER = 'test-master-secret-0123456789abcdef';
const PUBLIC = async () => ['93.184.216.34'];
const T = { jurisdiction: 'GB', subject: 'Your rent', greeting: 'Hello', closing: 'Thanks', requiredWording: '' };
let db: RootDb, close: () => Promise<void>;
const lease = (i: number, o: Partial<LeaseRow> = {}): LeaseRow => ({ siteId: 'A', leaseId: `L${i}`, unitId: `${200 + i}`, tenantId: `T${i}`, tenantName: `Priya Example${i}`, email: `t${i}@example.test`, postalAddress: 'x', moveInDate: '2022-01-01', moveOutDate: null, currentRent: 9500, billingDay: 1, status: 'active', onPromo: false, promoEndDate: null, delinquent: false, latePaymentLast6m: false, ...o });
class Mailer implements W.TenantMailer { async send(m: { idempotencyKey: string }) { return { providerId: m.idempotencyKey }; } }

async function makeOrg(name: string, leases = [0, 1, 2, 3].map(i => lease(i))): Promise<string> {
  const org = await W.createOrganization(db, { name, currency: 'GBP', locale: 'en-GB', ownerUserId: 'owner' });
  await db.update(s.organization).set({ featureEnabled: true }).where(eq(s.organization.id, org));
  await withOrg(db, org, async o => {
    const c: W.Ctx = { o, actor: { kind: 'user', userId: 'owner' }, now: START };
    const site = await W.createSite(c, { externalId: 'A', name: 'Site A', address: 'x', timeZone: 'Europe/London', jurisdiction: 'GB', contact: 'c' });
    await W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 12900, area: null }], units: [...leases.map(l => ({ siteId: 'A', unitId: l.unitId, label: `Unit ${l.unitId}`, unitType: '10×10', status: 'occupied' as const }))], leases, dataAsOf: START });
    await W.confirmNoticePeriod(c, site, 30, true);
    await W.saveTemplate(c, { ...T, kind: 'increase' }); await W.saveTemplate(c, { ...T, kind: 'correction' });
    await W.updateSettings(c, { enabled: true, holdout_pct: 0, risk_bands_allowed: ['low', 'medium', 'high'] });
    await W.changeMode(c, 'approve_all');
  });
  return org;
}
const as = <R>(org: string, now: Date, fn: (c: W.Ctx) => Promise<R>) => withOrg(db, org, o => fn({ o, actor: { kind: 'user', userId: 'owner' }, now }));
async function noticed(org: string) {
  await as(org, START, c => W.startRun(c, 'manual', { seed: 'x' }));
  await as(org, START, async c => W.approve(c, (await c.o.tx.select().from(s.recommendation)).map(r => r.id)));
  await W.sendDueNotices(db, org, new Mailer(), SEND);
}
type Call = { url: string; body: string; headers: Record<string, string> };
function fakeFetch(status: number | (() => number), calls: Call[]): typeof fetch {
  return (async (u: URL | string, init?: RequestInit) => {
    calls.push({ url: String(u), body: String(init?.body), headers: init?.headers as Record<string, string> });
    return new Response('', { status: typeof status === 'function' ? status() : status });
  }) as typeof fetch;
}
const deliver = (now: Date, f: typeof fetch) => deliverEvents({ db, now: () => now, master: MASTER, fetch: f, resolve: PUBLIC });

beforeEach(async () => { ({ db, close } = await openTestDb()); await db.insert(s.appUser).values({ id: 'owner', email: 'owner@example.test' }); });
afterEach(async () => { await close?.(); close = async () => undefined; });

describe('signing', () => {
  const body = '{"a":1}', secret = 'whsec_test', now = 1_800_000_000_000;
  it('verifies a good signature and refuses tampering, other secrets, and replays outside 5 minutes', () => {
    const h = sign(secret, body, now);
    expect(verify(secret, body, h, now)).toEqual({ ok: true });
    expect(verify(secret, body, h, now + 299_000)).toEqual({ ok: true });
    expect(verify(secret, body, h, now + 301_000)).toEqual({ ok: false, reason: 'stale' });
    expect(verify(secret, '{"a":2}', h, now)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verify('whsec_other', body, h, now)).toEqual({ ok: false, reason: 'mismatch' });
    expect(verify(secret, body, null, now)).toEqual({ ok: false, reason: 'missing' });
    expect(verify(secret, body, 'v1=abc', now)).toEqual({ ok: false, reason: 'malformed' });
  });
  it('stores secrets encrypted and only the right key opens them', () => {
    const box = encrypt(MASTER, 'whsec_abc');
    expect(box).not.toContain('whsec_abc');
    expect(decrypt(MASTER, box)).toBe('whsec_abc');
    expect(() => decrypt('another-master-key-0123456789abcdef', box)).toThrow();
  });
});

describe('webhook addresses', () => {
  it('allow only https to public addresses', async () => {
    expect((await checkWebhookUrl('https://hooks.example.com/x', PUBLIC)).ok).toBe(true);
    for (const [u, ips] of [['http://hooks.example.com', ['93.184.216.34']], ['https://localhost/x', ['127.0.0.1']], ['https://10.0.0.5/x', []], ['https://internal.example.com', ['192.168.1.4']],
      ['https://meta.example.com', ['169.254.169.254']], ['https://v6.example.com', ['::1']], ['https://mapped.example.com', ['::ffff:10.1.2.3']], ['https://user:pw@hooks.example.com', ['93.184.216.34']], ['https://hooks.example.com:8443', ['93.184.216.34']]] as const)
      expect([u, (await checkWebhookUrl(u, async () => [...ips])).ok]).toEqual([u, false]);
    expect(isPrivateAddress('172.20.1.1')).toBe(true);
    expect(isPrivateAddress('172.32.1.1')).toBe(false);
  });
});

describe('outbox', () => {
  it('is atomic: a rolled-back change emits nothing', async () => {
    const org = await makeOrg('A');
    await expect(as(org, START, async c => { await emit(c.o, 'test.ping', { message: 'x' }, { now: START }); throw new Error('rollback'); })).rejects.toThrow('rollback');
    expect(await as(org, START, c => c.o.tx.select().from(ev.outboxEvent))).toEqual([]);
  });
  it('notices emit hand-off events (IDs and unit labels, no contact details); high-risk tenants also emit at-risk', async () => {
    const org = await makeOrg('A', [lease(0), lease(1), lease(2), lease(3, { moveInDate: '2025-10-01', latePaymentLast6m: true })]);
    await as(org, START, c => W.addEndpoint(c, MASTER, { name: 'Retention desk', url: 'https://hooks.example.com/in', eventTypes: ['revenue.increase_notice_sent', 'revenue.tenant_at_risk_after_increase'] }, PUBLIC));
    await noticed(org);
    const events = await as(org, SEND, c => c.o.tx.select().from(ev.outboxEvent));
    expect(events.filter(e => e.type === 'revenue.increase_notice_sent')).toHaveLength(4);
    const risk = events.filter(e => e.type === 'revenue.tenant_at_risk_after_increase');
    expect(risk).toHaveLength(1);
    expect(risk[0]!.payload).toMatchObject({ unitId: '203', unitLabel: 'Unit 203', tenantId: 'T3', currency: 'GBP' });
    expect(JSON.stringify(events)).not.toMatch(/Priya|example\.test/);

    const calls: Call[] = [];
    expect(await deliver(SEND, fakeFetch(200, calls))).toMatchObject({ delivered: 5, announced: 1 });
    const c0 = calls[0]!;
    const secretEnc = (await as(org, SEND, c => c.o.tx.select().from(ev.webhookEndpoint)))[0]!.secretEnc;
    expect(verify(decrypt(MASTER, secretEnc), c0.body, c0.headers['stowly-signature'], SEND.getTime())).toEqual({ ok: true });
    expect(JSON.parse(c0.body)).toMatchObject({ account: org, version: 1 });
    // The chat shows the hand-off only after the other system accepted it.
    const msgs = await as(org, SEND, c => c.o.tx.select().from(chat.chatMessage));
    expect(msgs.map(m => m.text)).toEqual(['✓ Flagged 1 at-risk tenant to Retention desk']);
    expect(await deliver(SEND, fakeFetch(200, calls))).toMatchObject({ delivered: 0, announced: 0 });
  });
  it('retries with backoff, then dead-letters; a dead delivery can be retried; nothing is announced', async () => {
    const org = await makeOrg('A');
    const { id } = await as(org, START, c => W.addEndpoint(c, MASTER, { name: 'Down', url: 'https://hooks.example.com/in', eventTypes: ['revenue.weekly_metrics'] }, PUBLIC));
    await as(org, START, c => W.sendTestEvent(c, id));
    const calls: Call[] = [];
    let t = START.getTime();
    for (let i = 0; i < MAX_ATTEMPTS + 2; i++) { await deliver(new Date(t), fakeFetch(503, calls)); t += 2 * 86_400_000; }
    expect(calls).toHaveLength(MAX_ATTEMPTS);
    const [d] = await as(org, START, c => c.o.tx.select().from(ev.webhookDelivery));
    expect(d).toMatchObject({ status: 'dead', attempts: MAX_ATTEMPTS, lastStatus: 503 });
    await as(org, new Date(t), c => W.retryDelivery(c, d!.id));
    expect((await deliver(new Date(t), fakeFetch(200, calls))).delivered).toBe(1);
  });
  it('an address that now resolves to a private network is never called, even after it was saved', async () => {
    const org = await makeOrg('A');
    const { id } = await as(org, START, c => W.addEndpoint(c, MASTER, { name: 'X', url: 'https://hooks.example.com/in', eventTypes: ['revenue.weekly_metrics'] }, PUBLIC));
    await as(org, START, c => W.sendTestEvent(c, id));
    const calls: Call[] = [];
    const r = await deliverEvents({ db, now: () => START, master: MASTER, fetch: fakeFetch(200, calls), resolve: async () => ['10.0.0.8'] });
    expect(r.failed).toBe(1);
    expect(calls).toEqual([]);
    expect((await as(org, START, c => c.o.tx.select().from(ev.webhookDelivery)))[0]!.lastError).toMatch(/^blocked/);
  });
  it('organizations never receive each other\'s events', async () => {
    const a = await makeOrg('A'), b = await makeOrg('B');
    await as(b, START, c => W.addEndpoint(c, MASTER, { name: 'B system', url: 'https://b.example.com/in', eventTypes: ['revenue.increase_notice_sent'] }, PUBLIC));
    await noticed(a);
    const calls: Call[] = [];
    await deliver(SEND, fakeFetch(200, calls));
    expect(calls).toEqual([]);
    expect(await as(b, SEND, c => c.o.tx.select().from(ev.outboxEvent))).toEqual([]);
  });
  it('only owners manage connections', async () => {
    const org = await makeOrg('A');
    await db.insert(s.appUser).values({ id: 'mgr', email: 'm@example.test' });
    await as(org, START, c => W.addMember(c, 'mgr', 'manager'));
    const r = await withOrg(db, org, o => W.addEndpoint({ o, actor: { kind: 'user', userId: 'mgr' }, now: START }, MASTER, { name: 'x', url: 'https://hooks.example.com', eventTypes: ['revenue.weekly_metrics'] }, PUBLIC).then(() => 'OK', (e: W.WorkflowError) => e.code));
    expect(r).toBe('FORBIDDEN');
  });
});

describe('incoming events', () => {
  const env = (type: string, data: unknown, id = 'evt_00000001') => JSON.stringify({ id, type, occurredAt: '2026-06-20T10:00:00Z', data });
  it('are validated strictly', () => {
    expect(parseInbound('nope')).toMatchObject({ ok: false });
    expect(parseInbound(env('tenant.exploded', { tenantId: 'T1' }))).toEqual({ ok: false, error: 'Unknown event type "tenant.exploded"' });
    expect(parseInbound(env('tenant.became_delinquent', { tenantId: 'T1', extra: 1 }))).toMatchObject({ ok: false });
    expect(parseInbound(env('tenant.became_delinquent', { tenantId: 'T1' }))).toMatchObject({ ok: true, type: 'tenant.became_delinquent' });
  });
  it('drop increases not yet noticed, flag noticed ones for the owner, and are applied once', async () => {
    const org = await makeOrg('A');
    await noticed(org);
    const consume = (body: string) => as(org, SEND, c => W.consumeInbound(c, parseInbound(body) as Extract<ReturnType<typeof parseInbound>, { ok: true }>));
    expect(await consume(env('tenant.move_out_requested', { tenantId: 'T0' }))).toEqual({ status: 'accepted', matched: true, dropped: 0, flagged: 1 });
    expect(await consume(env('tenant.move_out_requested', { tenantId: 'T0' }))).toEqual({ status: 'duplicate' });
    expect(await consume(env('tenant.became_delinquent', { tenantId: 'NOPE' }, 'evt_00000002'))).toEqual({ status: 'accepted', matched: false });
    const tasks = await as(org, SEND, c => c.o.tx.select().from(s.manualTask));
    expect(tasks.map(t => t.kind)).toEqual(['review_signal']);
    // Keep it: the task closes and the increase stays.
    await as(org, SEND, c => W.keepAfterSignal(c, tasks[0]!.id));
    expect((await as(org, SEND, c => c.o.tx.select().from(s.recommendation))).every(r => r.status === 'notice_sent')).toBe(true);
  });
  it('before a notice, the increase is dropped with the reason, and the next plan treats the tenant as excluded or high risk', async () => {
    const org = await makeOrg('A');
    await as(org, START, c => W.startRun(c, 'manual', { seed: 'x' }));
    const consume = (body: string) => as(org, START, c => W.consumeInbound(c, parseInbound(body) as Extract<ReturnType<typeof parseInbound>, { ok: true }>));
    expect(await consume(env('tenant.became_delinquent', { tenantId: 'T1' }))).toMatchObject({ dropped: 1, flagged: 0 });
    expect(await consume(env('tenant.complaint_logged', { tenantId: 'T2' }, 'evt_00000003'))).toMatchObject({ dropped: 1 });
    const recs = await as(org, START, c => c.o.tx.select().from(s.recommendation));
    expect(recs.filter(r => r.status === 'invalidated').map(r => r.statusReason).sort()).toEqual(['COMPLAINT_LOGGED', 'TENANT_DELINQUENT']);
    await as(org, START, c => W.updateSettings(c, { risk_bands_allowed: ['low', 'medium'] }));
    await as(org, START, c => W.startRun(c, 'manual', { seed: 'y' }));
    const skips = await as(org, START, c => c.o.tx.select().from(s.leaseSkip));
    const latest = skips.filter(k => k.reason === 'DELINQUENT' || k.reason === 'RISK_BAND_NOT_ALLOWED').map(k => k.reason).sort();
    expect(latest).toEqual(expect.arrayContaining(['DELINQUENT', 'RISK_BAND_NOT_ALLOWED']));
    const live = await as(org, START, c => c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'pending_approval')));
    expect(live).toHaveLength(2);
  });
});
