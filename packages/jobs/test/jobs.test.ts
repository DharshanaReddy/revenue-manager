import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FakeLlm } from '@stowly/assistant';
import { MockConnector, type LeaseRow } from '@stowly/connectors';
import { chat, openTestDb, s, withOrg, type RootDb } from '@stowly/db';
import { EmailChannel, FakeEmail } from '@stowly/messaging';
import { Logger, Metrics } from '@stowly/ops';
import * as W from '@stowly/workflows';
import { tick, type JobDeps } from '../src/index.ts';

// Monday 15 June 2026. London is UTC+1.
const at = (iso: string) => new Date(iso);
const T = { jurisdiction: 'GB', subject: 'Your rent', greeting: 'Hello', closing: 'Thanks', requiredWording: '' };
const lease = (i: number): LeaseRow => ({ siteId: 'A', leaseId: `L${i}`, unitId: `${200 + i}`, tenantId: `T${i}`, tenantName: `Priya Example${i}`, email: `t${i}@example.test`, postalAddress: 'x', moveInDate: '2022-01-01', moveOutDate: null, currentRent: 9500 + i * 100, billingDay: 1, status: 'active', onPromo: false, promoEndDate: null, delinquent: false, latePaymentLast6m: false });
let db: RootDb, close: () => Promise<void>, org: string, mail: FakeEmail, lines: Record<string, unknown>[], metrics: Metrics;

class Mailer implements W.TenantMailer { sent: string[] = []; async send(m: { to: string; idempotencyKey: string }) { this.sent.push(m.to); return { providerId: m.idempotencyKey }; } }

async function makeOrg(name: string, data: Date, enabled = true): Promise<string> {
  const id = await W.createOrganization(db, { name, currency: 'GBP', locale: 'en-GB', ownerUserId: 'owner' });
  await withOrg(db, id, async o => {
    await o.tx.update(s.organization).set({ featureEnabled: enabled });
    const c: W.Ctx = { o, actor: { kind: 'user', userId: 'owner' }, now: data };
    const site = await W.createSite(c, { externalId: 'A', name: 'Site A', address: 'x', timeZone: 'Europe/London', jurisdiction: 'GB', contact: 'c' });
    const leases = [0, 1, 2, 3].map(lease);
    await W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 12900, area: null }], units: leases.map(l => ({ siteId: 'A', unitId: l.unitId, label: `Unit ${l.unitId}`, unitType: '10×10', status: 'occupied' as const })), leases, dataAsOf: data });
    await W.confirmNoticePeriod(c, site, 30, true);
    await W.saveTemplate(c, { ...T, kind: 'increase' }); await W.saveTemplate(c, { ...T, kind: 'correction' });
    await W.updateSettings(c, { enabled: true, holdout_pct: 0 });
    await W.changeMode(c, 'approve_all');
  });
  return id;
}
beforeEach(async () => {
  ({ db, close } = await openTestDb());
  await db.insert(s.appUser).values({ id: 'owner', email: 'owner@example.test', emailVerified: true });
  mail = new FakeEmail(); lines = []; metrics = new Metrics();
  org = await makeOrg('Demo', at('2026-06-15T04:00:00Z'));
});
afterEach(async () => { await close?.(); close = async () => undefined; });
const deps = (now: Date, o: Partial<JobDeps> = {}): JobDeps => ({
  db, now: () => now, log: new Logger(l => lines.push(JSON.parse(l) as Record<string, unknown>), metrics), connector: new MockConnector({ sites: [], types: [], units: [], leases: [], history: [] }),
  mailer: null, llm: null, email: new EmailChannel(mail, { from: 'robin@example.test', replyDomain: 'reply.example.test', baseUrl: 'https://app.example.test' }), ...o,
});
const runs = (id = org) => withOrg(db, id, o => o.tx.select().from(s.run));

describe('scheduled work', () => {
  it('makes the weekly plan from 06:00 Monday local time, once, and tells the owner', async () => {
    expect((await tick(deps(at('2026-06-15T04:30:00Z')))).runs).toBe(0); // 05:30 London
    const r = await tick(deps(at('2026-06-15T05:10:00Z'))); // 06:10 London
    expect(r).toMatchObject({ orgs: 1, runs: 1, errors: 0, delivered: 0 }); // still quiet hours until 08:00
    expect((await tick(deps(at('2026-06-15T05:20:00Z')))).runs).toBe(0);
    // At 08:01 the weekly report is due too; both go in one message.
    expect((await tick(deps(at('2026-06-15T07:01:00Z')))).delivered).toBe(2);
    expect(mail.sent.map(m => m.subject)).toEqual(['A new pricing plan is ready (+1 more)']);
    expect(await runs()).toHaveLength(1);
    expect(lines.find(l => l.event === 'run.created')).toMatchObject({ orgId: org });
  });
  it('without a tenant email provider, approved notices wait; with one, they go', async () => {
    await tick(deps(at('2026-06-15T05:10:00Z')));
    await withOrg(db, org, async o => W.approve({ o, actor: { kind: 'user', userId: 'owner' }, now: at('2026-06-15T05:15:00Z') }, (await o.tx.select().from(s.recommendation)).map(r => r.id)));
    const sendTime = at('2026-06-16T08:30:00Z');
    expect((await tick(deps(sendTime))).noticesSent).toBe(0);
    const mailer = new Mailer();
    expect((await tick(deps(sendTime, { mailer }))).noticesSent).toBe(4);
    expect((await tick(deps(sendTime, { mailer }))).noticesSent).toBe(0);
  });
  it('switched-off organizations are skipped quietly; one failing step does not stop the rest', async () => {
    const off = await makeOrg('Off', at('2026-06-15T04:00:00Z'), false);
    const boom = new FakeLlm(() => { throw new Error('unexpected'); });
    const r = await tick(deps(at('2026-06-15T05:10:00Z'), { llm: boom }));
    expect(r).toMatchObject({ orgs: 2, runs: 1, errors: 1 });
    expect(await runs(off)).toHaveLength(0);
    expect(lines.filter(l => l.level === 'error')).toEqual([expect.objectContaining({ event: 'job.failed', step: 'explain', orgId: org, errorName: 'Error' })]);
    expect(JSON.stringify(lines)).not.toMatch(/Priya|example\.test/);
  });
  it('the weekly report goes out from 08:00 Monday, once a week', async () => {
    await tick(deps(at('2026-06-15T05:10:00Z')));
    expect((await tick(deps(at('2026-06-15T07:10:00Z')))).reports).toBe(1); // 08:10 London
    expect((await tick(deps(at('2026-06-15T09:10:00Z')))).reports).toBe(0);
    expect(await withOrg(db, org, o => o.tx.select().from(chat.proactiveMessage))).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'weekly_report' })]));
  });
  it('daily work records outcomes without errors', async () => {
    expect((await tick(deps(at('2026-06-15T05:10:00Z')), { daily: true })).errors).toBe(0);
  });
});
