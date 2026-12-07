import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { MockConnector, type LeaseRow } from '@stowly/connectors';
import { chat, openTestDb, s, withOrg, type RootDb } from '@stowly/db';
import * as W from '../src/index.ts';

const DAY = 86_400_000;
const START = new Date('2026-06-15T10:00:00Z'); // Monday
const plus = (d: Date, days: number) => new Date(d.getTime() + days * DAY);
const TEMPLATE = { jurisdiction: 'GB', subject: 'Your rent', greeting: 'Hello', closing: 'Thank you', requiredWording: 'REQUIRED WORDING' };

class Mailer implements W.TenantMailer {
  sent: { to: string; body: string; subject: string; idempotencyKey: string }[] = [];
  fail = 0;
  hook: (() => Promise<void>) | null = null;
  async send(m: Mailer['sent'][number]) {
    if (this.fail > 0) { this.fail--; throw new Error('down'); }
    this.sent.push(m);
    await this.hook?.();
    return { providerId: 'p' + this.sent.length };
  }
}
let db: RootDb, close: () => Promise<void>, org: string, site: string, mailer: Mailer, conn: MockConnector;
const owner: W.Actor = { kind: 'user', userId: 'owner' };
const run = <T>(now: Date, fn: (c: W.Ctx) => Promise<T>, actor: W.Actor = owner) => withOrg(db, org, o => fn({ o, actor, now }));
const lease = (i: number, o: Partial<LeaseRow> = {}): LeaseRow => ({
  siteId: 'A', leaseId: `L${i}`, unitId: `${200 + i}`, tenantId: `T${i}`, tenantName: `Secret Name ${i}`, email: `t${i}@example.test`, postalAddress: 'x', moveInDate: '2022-01-01', moveOutDate: null,
  currentRent: 9500, billingDay: 1, status: 'active', onPromo: false, promoEndDate: null, delinquent: false, latePaymentLast6m: false, ...o,
});
let leases: LeaseRow[];
const imp = (now: Date, ls = leases) => run(now, c => W.importData(c, { leases: ls, dataAsOf: now }));
async function setup(opts: { n?: number; holdout?: number; mode?: 'approve_all' | 'auto_within_guardrails' | 'shadow'; over?: (i: number) => Partial<LeaseRow> } = {}) {
  const n = opts.n ?? 4;
  ({ db, close } = await openTestDb());
  mailer = new Mailer(); conn = new MockConnector({ sites: [], types: [], units: [], leases: [], history: [] });
  await db.insert(s.appUser).values(['owner', 'manager', 'viewer', 'stranger'].map(id => ({ id, email: `${id}@example.test` })));
  org = await W.createOrganization(db, { name: 'Demo', currency: 'GBP', locale: 'en-GB', ownerUserId: 'owner' });
  await db.update(s.organization).set({ featureEnabled: true });
  await run(START, async c => {
    await W.addMember(c, 'manager', 'manager'); await W.addMember(c, 'viewer', 'viewer');
    site = await W.createSite(c, { externalId: 'A', name: 'Site A', address: 'x', timeZone: 'Europe/London', jurisdiction: 'GB', contact: 'call us' });
    leases = Array.from({ length: n }, (_, i) => lease(i, opts.over?.(i)));
    await W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 12900, area: null }], units: leases.map(l => ({ siteId: 'A', unitId: l.unitId, label: `Unit ${l.unitId} (10×10)`, unitType: '10×10', status: 'occupied' as const })), leases, dataAsOf: START });
    await W.confirmNoticePeriod(c, site, 30, true);
    await W.saveTemplate(c, { ...TEMPLATE, kind: 'increase' }); await W.saveTemplate(c, { ...TEMPLATE, kind: 'correction', subject: 'Correction' });
    await W.updateSettings(c, { enabled: true, holdout_pct: opts.holdout ?? 0 });
    const mode = opts.mode ?? 'approve_all';
    if (mode !== 'shadow') await W.changeMode(c, mode, 'ENABLE AUTO');
  });
}
const recs = () => run(START, async c => (await c.o.tx.select().from(s.recommendation)).sort((a, b) => (a.explanation < b.explanation ? -1 : 1)));
const status = async () => (await recs()).map(r => r.status);
const start = (now = START, trigger: 'manual' | 'schedule' = 'manual') => run(now, c => W.startRun(c, trigger, { seed: 'fixed' }));
const approveAll = async (now = START) => run(now, async c => W.approve(c, (await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'pending_approval'))).map(r => r.id)));
/** 2026-06-16 09:30 London, after the Tuesday 09:00 send time. Noticed 16 Jun + 30 = 16 Jul, billed on the 1st = 1 Aug. */
const SEND = new Date('2026-06-16T08:30:00Z');
const EFFECTIVE = new Date('2026-08-01T09:00:00Z');
async function noticed() { await start(); await approveAll(); await W.sendDueNotices(db, org, mailer, SEND); }
const code = (p: Promise<unknown>) => p.then(() => 'OK', (e: W.WorkflowError) => e.code ?? e.message);
const tasks = () => run(START, c => c.o.tx.select().from(s.manualTask));
afterEach(async () => { await close?.(); close = async () => undefined; });

describe('transitions', () => {
  beforeEach(() => setup({ n: 1 }));
  it('final states go nowhere and nothing unapproved reaches a notice', () => {
    for (const x of ['rejected', 'expired', 'invalidated', 'cancelled', 'reverted', 'notice_failed'] as const) expect(W.TRANSITIONS[x]).toEqual([]);
    const toNotice = Object.entries(W.TRANSITIONS).filter(([, t]) => t.includes('notice_sent')).map(([f]) => f).sort();
    expect(toNotice).toEqual(['approved', 'awaiting_mail_confirmation', 'edited', 'held']);
    const toApplied = Object.entries(W.TRANSITIONS).filter(([, t]) => t.includes('applied')).map(([f]) => f).sort();
    expect(toApplied).toEqual(['apply_failed', 'awaiting_manual_apply', 'notice_sent']);
  });
  it('a stale copy of the row loses', async () => {
    await start(); const [r] = await recs();
    await run(START, c => W.reject(c, [r!.id]));
    expect(await code(run(START, c => W.transition(c, r!, 'approved')))).toBe('CONFLICT');
  });
});

describe('setup and roles', () => {
  beforeEach(() => setup({ n: 2 }));
  it('viewers and strangers cannot act', async () => {
    await start(); const [r] = await recs();
    for (const userId of ['viewer', 'stranger']) for (const f of [(c: W.Ctx): Promise<unknown> => W.approve(c, [r!.id]), (c: W.Ctx) => W.startRun(c, 'manual'), (c: W.Ctx) => W.pause(c), (c: W.Ctx) => W.editAmount(c, r!.id, 9900)])
      expect(await code(run(START, f, { kind: 'user', userId }))).toBe('FORBIDDEN');
    expect(await code(run(START, c => W.changeMode(c, 'shadow'), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
    expect(await code(run(START, c => W.approve(c, [r!.id]), { kind: 'user', userId: 'manager' }))).toBe('OK');
  });
  it('a member of one organization is nobody in another', async () => {
    await start(); const [r] = await recs();
    const other = await W.createOrganization(db, { name: 'Other', currency: 'GBP', locale: 'en-GB', ownerUserId: 'stranger' });
    const as = (userId: string) => withOrg(db, other, o => W.approve({ o, actor: { kind: 'user', userId }, now: START }, [r!.id]));
    expect(await code(as('owner'))).toBe('FORBIDDEN');
    expect(['NOT_READY', 'NOT_FOUND']).toContain(await code(as('stranger')));
    expect((await recs())[0]!.status).toBe('pending_approval');
  });
  it('mode changes need setup and the typed phrase', async () => {
    expect(await code(run(START, c => W.changeMode(c, 'auto_within_guardrails', 'yes')))).toBe('INVALID');
    expect(await code(run(START, c => W.updateSettings(c, { mode: 'auto_within_guardrails' })))).toBe('INVALID');
    await run(START, c => W.createSite(c, { externalId: 'B', name: 'B', address: 'x', timeZone: 'UTC', jurisdiction: 'GB', contact: 'c' }));
    expect(await code(run(START, c => W.changeMode(c, 'approve_all')))).toBe('NOT_READY');
    expect(await code(run(START, c => W.confirmNoticePeriod(c, site, 30, false)))).toBe('INVALID');
    expect(await code(run(START, c => W.addMember(c, 'owner', 'viewer')))).toBe('INVALID');
  });
  it('a failed import changes nothing', async () => {
    expect(await code(run(START, c => W.importData(c, { leases: [lease(0, { currentRent: 1 }), lease(9)], dataAsOf: START })))).toBe('INVALID');
    expect((await run(START, c => c.o.tx.select().from(s.lease))).map(l => l.currentRent)).toEqual([9500, 9500]);
  });
  it('re-import does not duplicate, and a missing lease is flagged rather than ended', async () => {
    await imp(START); const r = await imp(plus(START, 1), [leases[0]!]);
    expect(r.missingLeases).toHaveLength(1);
    const ls = await run(START, c => c.o.tx.select().from(s.lease));
    expect(ls.map(l => l.status).sort()).toEqual(['active', 'missing_from_import']);
    expect(await code(imp(START))).toBe('INVALID'); // older than what we have
  });
});

describe('runs', () => {
  it('shadow mode proposes but nothing can be approved, sent or held out', async () => {
    await setup({ mode: 'shadow', holdout: 50 }); await start();
    expect(await status()).toEqual(['draft', 'draft', 'draft', 'draft']);
    const ids = (await recs()).map(r => r.id);
    expect(await code(run(START, c => W.approve(c, ids)))).toBe('NOT_READY');
    await W.sendDueNotices(db, org, mailer, plus(START, 30));
    expect(mailer.sent).toEqual([]);
    expect(await run(START, c => c.o.tx.select().from(s.holdoutAssignment))).toEqual([]);
  });
  it('scheduled runs happen once per period; a new run replaces the old plan', async () => {
    await setup({ n: 2 });
    const a = await start(START, 'schedule'), b = await start(plus(START, 1), 'schedule');
    expect(b).toEqual({ runId: a.runId, created: false });
    await start(plus(START, 1));
    expect((await status()).sort()).toEqual(['invalidated', 'invalidated', 'pending_approval', 'pending_approval']);
  });
  it('stale sites and switched-off organizations get nothing', async () => {
    await setup({ n: 1 }); await start(plus(START, 8));
    expect((await run(START, c => c.o.tx.select().from(s.leaseSkip)))[0]!.reason).toBe('STALE_DATA');
    await db.update(s.organization).set({ featureEnabled: false });
    expect(await code(start())).toBe('NOT_READY');
  });
  it('holds out whole tenants for 180 days, and never twice running', async () => {
    await setup({ n: 12, holdout: 25, over: i => ({ tenantId: `T${Math.floor(i / 2)}` }) }); await start();
    const a = await run(START, c => c.o.tx.select().from(s.holdoutAssignment));
    const groups = new Map<string, Set<string>>(); for (const x of a) groups.set(x.tenantId, (groups.get(x.tenantId) ?? new Set()).add(x.group));
    expect([...groups.values()].every(g => g.size === 1)).toBe(true);
    const ctl = new Set(a.filter(x => x.group === 'control').map(x => x.tenantId));
    expect(ctl.size).toBeGreaterThan(0);
    expect((await recs()).some(r => ctl.has(r.tenantId))).toBe(false);
    const later = plus(START, 100); await imp(later); await start(later);
    expect((await run(later, c => c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'pending_approval')))).some(r => ctl.has(r.tenantId))).toBe(false);
    const after = plus(START, 182); await imp(after); await start(after);
    const second = (await run(after, c => c.o.tx.select().from(s.holdoutAssignment))).filter(x => x.startsOn > '2026-10-01');
    for (const t of ctl) expect(second.filter(x => x.tenantId === t).every(x => x.group === 'treatment' && !x.randomized)).toBe(true);
    expect(second.some(x => ctl.has(x.tenantId))).toBe(true);
  });
  it('what-if writes nothing', async () => {
    await setup({ n: 3 });
    const tables = [s.run, s.recommendation, s.leaseSkip, s.auditEvent, s.revenueSettings, s.holdoutAssignment] as const;
    const snap = () => run(START, async c => JSON.stringify(await Promise.all(tables.map(t => c.o.tx.select().from(t)))));
    const before = await snap();
    const r = await run(START, c => W.runWhatIf(c, { max_increase_pct: 5 }), { kind: 'user', userId: 'viewer' });
    expect(r.forecast.grossMonthly).toBe(1200);
    expect(await snap()).toBe(before);
  });
  it('explanations carry figures but no tenant details', async () => {
    await setup({ n: 1 }); await start();
    expect((await recs())[0]!.explanation).toBe('Unit 200 (10×10) pays £95/month; new customers pay £129 and this size is 100% full. Suggest +£9 (9.5%), capped by your 10% limit.');
  });
  it('auto mode approves all but high risk', async () => {
    await setup({ n: 2, mode: 'auto_within_guardrails', over: i => ({ latePaymentLast6m: i === 1 }) });
    await run(START, async c => {
      await W.updateSettings(c, { max_increase_pct: 15, gap_capture_pct: 75, risk_bands_allowed: ['low', 'medium', 'high'] });
      await W.importData(c, { history: [{ siteId: 'A', leaseId: 'L1', oldRent: 9000, newRent: 9500, effectiveDate: '2025-05-01' }], dataAsOf: START });
    });
    await start();
    expect((await recs()).map(r => [r.riskBand, r.status, r.decidedBy])).toEqual([['medium', 'approved', 'system'], ['high', 'pending_approval', null]]);
    await W.sendDueNotices(db, org, mailer, START);
    expect(mailer.sent).toEqual([]); // the undo window still applies
  });
});

describe('approvals', () => {
  beforeEach(() => setup({ n: 2 }));
  it('double approval is harmless', async () => {
    await start(); const ids = (await recs()).map(r => r.id);
    expect((await run(START, c => W.approve(c, ids))).changed).toHaveLength(2);
    expect(await run(START, c => W.approve(c, ids))).toEqual({ changed: [], alreadyDone: expect.arrayContaining(ids), refused: [] });
  });
  it('edits obey caps and say the maximum', async () => {
    await start(); const [r] = await recs();
    await expect(run(START, c => W.editAmount(c, r!.id, 12000))).rejects.toThrow(/most allowed is £104\.50/);
    expect(await code(run(START, c => W.editAmount(c, r!.id, 9500)))).toBe('INVALID');
    expect(await run(START, c => W.editAmount(c, r!.id, 10100))).toMatchObject({ status: 'edited', proposedRent: 10100, editedFromRent: 10400, delta: 600 });
  });
  it('plans expire', async () => {
    await start(); const late = plus(START, 7);
    expect(await code(approveAll(late))).toBe('CONFLICT');
    expect(await run(plus(START, 8), c => W.expireOld(c))).toBe(2);
    expect(await status()).toEqual(['expired', 'expired']);
  });
});

describe('notices', () => {
  it('waits for the undo window, then sends with the full notice period', async () => {
    await setup({ n: 2 }); await start(); await approveAll();
    await W.sendDueNotices(db, org, mailer, new Date('2026-06-16T07:59:00Z'));
    expect(mailer.sent).toHaveLength(0);
    await W.sendDueNotices(db, org, mailer, SEND); await W.sendDueNotices(db, org, mailer, SEND);
    expect(mailer.sent).toHaveLength(2);
    for (const x of ['Current rent: £95', 'New rent: £104', '1 August 2026', 'REQUIRED WORDING', 'call us']) expect(mailer.sent[0]!.body).toContain(x);
    expect((await recs()).map(r => r.effectiveDate)).toEqual(['2026-08-01', '2026-08-01']);
  });
  it('one notice covers all of a tenant\'s units, after every one is decided', async () => {
    await setup({ n: 2, over: i => ({ tenantId: 'SAME', billingDay: i ? 20 : 1 }) }); await start(); const [a, b] = await recs();
    await run(START, c => W.approve(c, [a!.id]));
    await W.sendDueNotices(db, org, mailer, SEND); expect(mailer.sent).toHaveLength(0);
    await run(START, c => W.approve(c, [b!.id]));
    await W.sendDueNotices(db, org, mailer, SEND);
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.body).toMatch(/Unit 200[\s\S]*1 August 2026[\s\S]*Unit 201[\s\S]*20 July 2026/);
  });
  it.each<[string, Partial<LeaseRow>, string]>([['moved out', { status: 'ended', moveOutDate: '2026-06-15' }, 'INACTIVE'], ['delinquent', { delinquent: true }, 'DELINQUENT'], ['rent changed', { currentRent: 9600 }, 'RENT_CHANGED']])('revalidates: %s', async (_n, change, reason) => {
    await setup({ n: 1 }); await start(); await approveAll();
    await imp(SEND, [lease(0, change)]); await W.sendDueNotices(db, org, mailer, SEND);
    expect(mailer.sent).toHaveLength(0);
    expect((await recs())[0]).toMatchObject({ status: 'invalidated', statusReason: reason });
  });
  it('revalidates: cap broken by a lower street rate', async () => {
    await setup({ n: 1 }); await start(); await approveAll();
    await run(SEND, c => W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 10000, area: null }], leases, dataAsOf: SEND }));
    await W.sendDueNotices(db, org, mailer, SEND);
    expect((await recs())[0]).toMatchObject({ status: 'invalidated', statusReason: 'BREAKS_CAP' });
  });
  it('stale or missing data waits and asks; it neither sends nor cancels', async () => {
    await setup({ n: 1 }); await start(); await approveAll();
    await W.sendDueNotices(db, org, mailer, new Date('2026-06-18T10:00:00Z'));
    expect(mailer.sent).toHaveLength(0); expect(await status()).toEqual(['approved']);
    expect((await tasks()).map(t => t.kind)).toEqual(['fresh_data']);
  });
  it('a retry on a later day moves the effective date instead of shortening notice', async () => {
    await setup({ n: 1, over: () => ({ billingDay: 16 }) }); await start(); await approveAll();
    mailer.fail = 1; await W.sendDueNotices(db, org, mailer, SEND);
    expect(await status()).toEqual(['approved']);
    const next = plus(SEND, 1); await imp(next); await W.sendDueNotices(db, org, mailer, next);
    expect((await recs())[0]).toMatchObject({ status: 'notice_sent', effectiveDate: '2026-08-16' }); // 17 Jul misses the 16th
  });
  it('gives up after the retry limit and never applies', async () => {
    await setup({ n: 1 }); await start(); await approveAll(); mailer.fail = 99;
    for (let i = 0; i < 8; i++) await W.sendDueNotices(db, org, mailer, new Date(SEND.getTime() + i * 8 * 3600_000 / 2));
    expect((await recs())[0]).toMatchObject({ status: 'notice_failed' });
    await imp(EFFECTIVE); await W.applyDue(db, org, conn, EFFECTIVE); expect(conn.writes.size).toBe(0);
  });
  it('a late bounce stops the increase', async () => {
    await setup({ n: 1 }); await noticed();
    const [r] = await recs(); await run(plus(SEND, 5), c => W.markBounced(c, r!.noticeId!));
    expect(await status()).toEqual(['notice_failed']);
  });
  it('cancelling while the email is in flight sends a correction', async () => {
    await setup({ n: 1 }); await start(); await approveAll(); const [r] = await recs();
    mailer.hook = async () => { mailer.hook = null; await W.revert(db, org, owner, r!.id, conn, SEND); };
    await W.sendDueNotices(db, org, mailer, SEND); await W.sendDueNotices(db, org, mailer, SEND);
    expect(mailer.sent.map(m => m.subject)).toEqual(['Your rent', 'Correction']);
    expect(await status()).toEqual(['cancelled']);
  });
  it('mailed letters: clock starts at posting, and late posting means a new letter', async () => {
    await setup({ n: 1, over: () => ({ email: null, billingDay: 21 }) }); await noticed();
    expect(mailer.sent).toHaveLength(0);
    const [r] = await recs(); expect(r).toMatchObject({ status: 'awaiting_mail_confirmation', effectiveDate: '2026-07-21' });
    const [n] = await run(SEND, c => c.o.tx.select().from(s.notice));
    expect((await W.noticePdf(n!)).length).toBeGreaterThan(500);
    const late = plus(SEND, 6); await imp(late);
    expect(await run(late, c => W.confirmMailed(c, n!.id, '2026-06-22'))).toBe('reissue');
    await W.sendDueNotices(db, org, mailer, late);
    const [r2] = await recs(); expect(r2!.status).toBe('awaiting_mail_confirmation');
    expect(await run(late, c => W.confirmMailed(c, r2!.noticeId!, '2026-06-22'))).toBe('confirmed');
    expect(await status()).toEqual(['notice_sent']);
  });
});

describe('apply', () => {
  it('applies on the date, once, and records history', async () => {
    await setup({ n: 1 }); await noticed();
    await imp(plus(EFFECTIVE, -1)); await W.applyDue(db, org, conn, plus(EFFECTIVE, -1)); expect(conn.writes.size).toBe(0);
    await imp(EFFECTIVE);
    expect((await W.applyDue(db, org, conn, EFFECTIVE)).applied).toBe(1); await W.applyDue(db, org, conn, EFFECTIVE);
    expect([...conn.writes.values()]).toEqual([{ leaseId: 'L0', newRent: 10400, effectiveDate: '2026-08-01' }]);
    expect(await run(EFFECTIVE, c => c.o.tx.select().from(s.rateHistory))).toMatchObject([{ oldRent: 9500, newRent: 10400, effectiveDate: '2026-08-01', source: 'this_product' }]);
  });
  it('revalidates before applying', async () => {
    await setup({ n: 1 }); await noticed(); await imp(EFFECTIVE, [lease(0, { delinquent: true })]);
    expect((await W.applyDue(db, org, conn, EFFECTIVE)).invalidated).toBe(1); expect(conn.writes.size).toBe(0);
  });
  it('stale data waits on the day and needs a new notice after it', async () => {
    await setup({ n: 1 }); await noticed();
    await W.applyDue(db, org, conn, EFFECTIVE); expect(await status()).toEqual(['notice_sent']);
    await W.applyDue(db, org, conn, plus(EFFECTIVE, 1)); expect((await recs())[0]).toMatchObject({ status: 'invalidated', statusReason: 'NEW_NOTICE_REQUIRED' });
    expect(conn.writes.size).toBe(0);
  });
  it('retries with backoff, then fails loudly', async () => {
    await setup({ n: 1 }); await noticed(); await imp(EFFECTIVE); conn.failNextWrites = 99;
    for (let i = 0; i < 8; i++) await W.applyDue(db, org, conn, new Date(EFFECTIVE.getTime() + i * 5 * 3600_000));
    expect((await recs())[0]).toMatchObject({ status: 'apply_failed', applyAttempts: 5 });
    const [r] = await recs(); await run(EFFECTIVE, c => W.confirmManualApply(c, r!.id)); expect(await status()).toEqual(['applied']);
  });
  it('read-only systems get a task and CSV; only confirmation or an import counts as applied', async () => {
    await setup({ n: 2 }); conn = new MockConnector(conn.data, false); await noticed(); await imp(EFFECTIVE);
    expect((await W.applyDue(db, org, conn, EFFECTIVE)).manual).toBe(2);
    expect(await run(EFFECTIVE, c => c.o.tx.select().from(s.rateHistory))).toEqual([]);
    const csv = await run(EFFECTIVE, c => W.manualApplyCsv(c)); expect(csv).toContain('104.00'); expect(csv).not.toContain('Secret');
    const [a] = await recs(); await run(EFFECTIVE, c => W.confirmManualApply(c, a!.id));
    await imp(plus(EFFECTIVE, 1), leases.map(l => ({ ...l, currentRent: 10400 })));
    expect(await status()).toEqual(['applied', 'applied']);
  });
});

describe('revert and stop', () => {
  it('before the notice: cancel, nothing sent', async () => {
    await setup({ n: 1 }); await start(); await approveAll(); const [r] = await recs();
    expect(await W.revert(db, org, owner, r!.id, conn, START)).toBe('cancelled');
    await W.sendDueNotices(db, org, mailer, SEND); expect(mailer.sent).toHaveLength(0);
    expect(await W.revert(db, org, owner, r!.id, conn, START)).toBe('already');
  });
  it('after the notice: correction, never applied', async () => {
    await setup({ n: 1 }); await noticed(); const [r] = await recs();
    expect(await W.revert(db, org, owner, r!.id, conn, SEND)).toBe('reverted');
    await W.sendDueNotices(db, org, mailer, SEND);
    expect(mailer.sent[1]!.body).toContain('will not go ahead. Your rent is £95');
    await imp(EFFECTIVE); await W.applyDue(db, org, conn, EFFECTIVE); expect(conn.writes.size).toBe(0);
  });
  it('after applying: restores through the connector', async () => {
    await setup({ n: 1 }); await noticed(); await imp(EFFECTIVE); await W.applyDue(db, org, conn, EFFECTIVE); const [r] = await recs();
    expect(await W.revert(db, org, owner, r!.id, conn, plus(EFFECTIVE, 1))).toBe('reverted');
    expect(conn.writes.get(`revert:${r!.id}`)).toMatchObject({ newRent: 9500 });
    expect((await run(START, c => c.o.tx.select().from(s.lease)))[0]!.currentRent).toBe(9500);
  });
  it('after a manual apply: restore counts only when confirmed', async () => {
    await setup({ n: 1 }); conn = new MockConnector(conn.data, false); await noticed(); await imp(EFFECTIVE); await W.applyDue(db, org, conn, EFFECTIVE);
    const [r] = await recs(); await run(EFFECTIVE, c => W.confirmManualApply(c, r!.id));
    expect(await W.revert(db, org, owner, r!.id, conn, EFFECTIVE)).toBe('manual_restore'); expect(await status()).toEqual(['applied']);
    await run(EFFECTIVE, c => W.confirmManualRestore(c, r!.id)); expect(await status()).toEqual(['reverted']);
  });
  it('a viewer cannot revert', async () => {
    await setup({ n: 1 }); await start(); await approveAll(); const [r] = await recs();
    expect(await code(W.revert(db, org, { kind: 'user', userId: 'viewer' }, r!.id, conn, START))).toBe('FORBIDDEN');
  });
  it('STOP halts unsent notices and holds noticed increases', async () => {
    await setup({ n: 2 }); await noticed();
    expect(await run(SEND, c => W.pause(c))).toEqual({ held: 2, noticedHeld: 2 });
    await imp(EFFECTIVE); await W.applyDue(db, org, conn, EFFECTIVE); expect(conn.writes.size).toBe(0);
    expect(await code(start(EFFECTIVE))).toBe('PAUSED');
    expect((await run(plus(EFFECTIVE, 1), c => W.resume(c, 'keep'))).invalidated).toBe(2);
  });
  it('resume can carry on, or cancel with corrections', async () => {
    await setup({ n: 2 }); await noticed(); await run(SEND, c => W.pause(c));
    expect((await run(SEND, c => W.resume(c, 'keep'))).resumed).toBe(2); expect(await status()).toEqual(['notice_sent', 'notice_sent']);
    await run(SEND, c => W.pause(c)); expect((await run(SEND, c => W.resume(c, 'cancel'))).cancelled).toBe(2);
    await W.sendDueNotices(db, org, mailer, SEND); expect(mailer.sent.filter(m => m.subject === 'Correction')).toHaveLength(2);
  });
  it('STOP while a rent write is in flight asks for the rent to be restored', async () => {
    await setup({ n: 1 }); await noticed(); await imp(EFFECTIVE);
    const real = conn.writeTenantRent.bind(conn); conn.writeTenantRent = async a => { await real(a); await run(EFFECTIVE, c => W.pause(c)); };
    await W.applyDue(db, org, conn, EFFECTIVE);
    expect((await tasks()).map(t => t.kind)).toContain('restore_rent'); expect(await status()).toEqual(['held']);
  });
});

describe('outcomes and privacy', () => {
  it('bills daily, honoring changes and move-outs', () => {
    expect(W.billedRent({ baseline: 9000, start: '2026-01-01', days: 90, changes: [], movedOut: null })).toBe(27000);
    expect(W.billedRent({ baseline: 9000, start: '2026-01-01', days: 90, changes: [{ on: '2026-01-31', rent: 12000 }], movedOut: null })).toBe(33000);
    expect(W.billedRent({ baseline: 9000, start: '2026-01-01', days: 90, changes: [], movedOut: '2026-01-31' })).toBe(9000);
  });
  it('records checkpoints once, skips unknown leases, and withholds a small result', async () => {
    await setup({ n: 4, holdout: 25 }); await start(); const at = plus(START, 91); await imp(at, leases.slice(0, 3));
    expect(await run(at, c => W.recordOutcomes(c))).toBe(9); expect(await run(at, c => W.recordOutcomes(c))).toBe(0);
    expect((await run(at, c => W.analyze(c, 90))).status).toBe('not_enough_data'); expect(await run(at, c => W.calibrateOrg(c))).toBe(false);
  });
  it('audit holds no tenant details, and erasure sticks across re-imports', async () => {
    await setup({ n: 1 }); await noticed();
    const t = (await run(SEND, c => c.o.tx.select().from(s.tenant)))[0]!;
    await run(SEND, c => W.eraseTenant(c, t.id)); await imp(plus(SEND, 1));
    expect((await run(SEND, c => c.o.tx.select().from(s.tenant)))[0]).toMatchObject({ name: 'Erased tenant', email: null });
    const audit = JSON.stringify(await run(SEND, c => c.o.tx.select().from(s.auditEvent)));
    expect(audit).not.toMatch(/Secret|t0@example/);
  });
});

describe('weekly report', () => {
  it('counts from stored records, compares forecast with actual like for like, and lists next steps', async () => {
    await setup({ n: 2 }); await noticed(); await imp(EFFECTIVE);
    expect((await W.applyDue(db, org, conn, EFFECTIVE)).applied).toBe(2);
    const r = await run(plus(EFFECTIVE, 1), c => W.weeklyReport(c), { kind: 'user', userId: 'viewer' });
    expect(r.applied).toEqual({ count: 2, monthly: 1800 });
    expect(r).toMatchObject({ earningMonthly: 1800, earningAnnual: 21600, scheduled: { count: 0 }, pending: { count: 0 }, week: { applied: 2, failed: 0, reverted: 0 }, lift: { status: 'not_enough_data' } });
    const recsNow = await recs();
    expect(r.forecastVsActual).toEqual({ items: 2, expected: Math.round(recsNow.reduce((a, x) => a + x.delta * (1 - x.expectedMoveOutProb), 0)), actual: 1800 });
    expect(r.nextSteps).toEqual(['Nothing needs you this week.']);
    // A tenant who left no longer counts as earning.
    await imp(plus(EFFECTIVE, 2), [leases[0]!, { ...leases[1]!, status: 'ended', moveOutDate: '2026-08-02' }]);
    expect((await run(plus(EFFECTIVE, 2), c => W.weeklyReport(c))).earningMonthly).toBe(900);
  });
  it('points at what needs doing', async () => {
    await setup({ n: 2 }); await start();
    const r = await run(plus(START, 8), c => W.weeklyReport(c));
    expect(r.pending.count).toBe(2);
    expect(await run(plus(START, 8), c => W.health(c))).toEqual({ applyFailed: 0, noticeFailed: 0, staleSites: 1, waitingForApproval: 2, openTasks: 0, messagesFailed: 0 });
    expect(r.nextSteps).toEqual([expect.stringMatching(/^2 increases \(\+£18\/month\) wait for your approval until 2026-06-22\.$/), 'Upload fresh data for Site A.']);
  });
});

describe('tenant data', () => {
  it('owner can find and export everything held about a tenant; the export is audited', async () => {
    await setup({ n: 2 }); await noticed();
    expect((await run(SEND, c => W.findTenants(c, '201'))).map(t => t.externalId)).toEqual(['T1']);
    expect((await run(SEND, c => W.findTenants(c, 'secret name 0'))).map(t => t.units)).toEqual([['200']]);
    const [t] = await run(SEND, c => W.findTenants(c, 'T0'));
    const x = await run(SEND, c => W.exportTenant(c, t!.id));
    expect(x.tenant).toMatchObject({ yourTenantId: 'T0', name: 'Secret Name 0', email: 't0@example.test' });
    expect(x.leases).toMatchObject([{ yourLeaseId: 'L0', unit: '200', currentRent: 9500 }]);
    expect(x.increases).toMatchObject([{ status: 'notice_sent', proposedRent: 10400 }]);
    expect(x.notices).toHaveLength(1);
    const audit = await run(SEND, c => c.o.tx.select().from(s.auditEvent).where(eq(s.auditEvent.action, 'tenant.exported')));
    expect(audit).toHaveLength(1); expect(JSON.stringify(audit)).not.toMatch(/Secret/);
    for (const who of ['manager', 'viewer']) {
      expect(await code(run(SEND, c => W.exportTenant(c, t!.id), { kind: 'user', userId: who }))).toBe('FORBIDDEN');
      expect(await code(run(SEND, c => W.findTenants(c, 'T0'), { kind: 'user', userId: who }))).toBe('FORBIDDEN');
    }
  });
  it('erasing also removes the name and email from chat history, and exports afterwards hold no details', async () => {
    await setup({ n: 2 }); await noticed();
    const [t] = await run(SEND, c => W.findTenants(c, 'T0'));
    await run(SEND, async c => {
      const [conv] = await c.o.tx.insert(chat.conversation).values({ orgId: org, userId: 'owner' }).returning();
      for (const text of ['Is SECRET NAME 0 ok?', 'mail t0@example.test please', 'Secret Name 1 is fine'])
        await c.o.tx.insert(chat.chatMessage).values({ orgId: org, conversationId: conv!.id, role: 'owner', channel: 'in_app', parts: [{ type: 'text', text }], text });
    });
    expect(await run(SEND, c => W.eraseTenant(c, t!.id))).toEqual({ chatMessagesScrubbed: 2 });
    const msgs = (await run(SEND, c => c.o.tx.select().from(chat.chatMessage))).map(m => m.text).sort();
    expect(msgs).toEqual(['Is [erased] ok?', 'Secret Name 1 is fine', 'mail [erased] please']);
    expect(JSON.stringify(await run(SEND, c => c.o.tx.select().from(chat.chatMessage)))).not.toMatch(/Secret Name 0|t0@example/i);
    const x = await run(SEND, c => W.exportTenant(c, t!.id));
    expect(JSON.stringify({ tenant: x.tenant, notices: x.notices })).not.toMatch(/Secret Name 0|t0@example/);
    expect(await code(run(SEND, c => W.eraseTenant(c, t!.id), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
  });
});

describe('self-serve setup and the rent-check import', () => {
  const B: W.NewBusiness = { name: 'New Co', currency: 'GBP', locale: 'en-GB', siteName: 'High St', address: '1 High St', timeZone: 'Europe/London', jurisdiction: 'GB', contact: '01234 567890' };
  const row = (unit: string, o: Partial<import('@stowly/core').KeptRow> = {}): import('@stowly/core').KeptRow => ({ unit, type: '10×10', rent: 9500, street: 12900, moveIn: '2022-01-15', lastIncrease: null, vacant: false, delinquent: null, ...o });
  it('creates a business in shadow mode, imports kept rows, and makes a shadow plan with no invented data', async () => {
    ({ db, close } = await openTestDb());
    await db.insert(s.appUser).values({ id: 'owner', email: 'owner@example.test' });
    org = await W.createBusiness(db, 'owner', B, START);
    const rows = [row('1'), row('2', { lastIncrease: '2026-03-01' }), row('3', { moveIn: '2022-01-31' }), row('4', { street: 13900 }), row('5', { vacant: true, rent: null, moveIn: null })];
    expect(await run(START, c => W.importRentCheck(c, { rows, billing: 'move_in', arrears: 'none' }))).toEqual({ units: 5, leases: 4 });
    const st = await run(START, c => W.loadSettings(c));
    expect(st.org).toMatchObject({ enabled: true, mode: 'shadow' });
    const ls = await run(START, c => c.o.tx.select().from(s.lease));
    expect(ls.map(l => [l.externalId, l.billingDay, l.delinquent]).sort()).toEqual([['rc-1', 15, false], ['rc-2', 15, false], ['rc-3', 31, false], ['rc-4', 15, false]]);
    expect((await run(START, c => c.o.tx.select().from(s.unitType)))[0]!.streetRate).toBe(12900);
    const t = await run(START, c => c.o.tx.select().from(s.tenant));
    expect(t.every(x => x.name === '(name not imported)' && x.email === null)).toBe(true);
    await start();
    const r = await recs();
    expect(r.every(x => x.status === 'draft')).toBe(true);
    expect(r.map(x => x.leaseId).length).toBe(3); // unit 2 was raised in March, so it waits
  });
  it('unknown billing days and arrears are left unknown, so those tenants are skipped, not guessed', async () => {
    ({ db, close } = await openTestDb());
    await db.insert(s.appUser).values({ id: 'owner', email: 'owner@example.test' });
    org = await W.createBusiness(db, 'owner', B, START);
    await run(START, c => W.importRentCheck(c, { rows: [row('1'), row('2'), row('3'), row('4'), row('5', { vacant: true, rent: null })], billing: 'unknown', arrears: 'unsure' }));
    await start();
    expect(await recs()).toEqual([]);
    expect(await code(run(START, c => W.importRentCheck(c, { rows: [row('1'), row('1')], billing: 'first', arrears: 'none' })))).toBe('INVALID');
  });
});


describe('seasonal timing', () => {
  // Notice on 16 Jun + 30 days, billed on the 1st: the increase would start 1 August.
  it('moves an increase out of a high month when it can, and says why', async () => {
    await setup({ n: 2 });
    await run(START, c => W.updateSettings(c, { blackout_months: [8] }));
    await start();
    const r = await recs();
    expect(r).toHaveLength(2);
    expect(r[0]!.reasonCodes).toContain('SEASONAL_SHIFT');
    expect(r[0]!.explanation).toMatch(/Starts after August, when move-outs here usually rise\.$/);
    await approveAll();
    await W.sendDueNotices(db, org, mailer, SEND);
    expect((await recs()).map(x => x.effectiveDate)).toEqual(['2026-09-01', '2026-09-01']);
    expect(mailer.sent[0]!.body).toMatch(/1 September 2026/);
  });
  it('defers to a later plan when the move would be too long, with a reason the owner can see', async () => {
    await setup({ n: 2 });
    await run(START, c => W.updateSettings(c, { blackout_months: [8, 9] }));
    await start();
    expect(await recs()).toEqual([]);
    const skips = await run(START, c => c.o.tx.select().from(s.leaseSkip));
    expect(skips.map(k => [k.reason, k.detail])).toEqual([['SEASONAL_DEFER', 'Site A|8'], ['SEASONAL_DEFER', 'Site A|8']]);
  });
  it('checks again when the notice really goes, and drops it rather than start in a high month', async () => {
    await setup({ n: 1 });
    await start(); await approveAll();
    await run(START, c => W.updateSettings(c, { blackout_months: [8, 9] }));
    await W.sendDueNotices(db, org, mailer, SEND);
    expect((await recs())[0]).toMatchObject({ status: 'invalidated', statusReason: 'SEASONAL_DEFER' });
    expect(mailer.sent).toEqual([]);
  });
  it('turned off, only owner blackouts apply', async () => {
    await setup({ n: 1 });
    await run(START, c => W.updateSettings(c, { avoid_high_move_out_months: false }));
    await start();
    expect((await recs())[0]!.reasonCodes).not.toContain('SEASONAL_SHIFT');
  });
});

describe('better notices', () => {
  const body = () => mailer.sent.map(m => m.body);
  it('locked parts are always there, even with empty editable wording', async () => {
    const t = W.renderNotice({ greeting: '', closing: '', requiredWording: '' }, [{ unitLabel: 'Unit 1, Site A', currentRent: '£95', newRent: '£104', effectiveDate: '1 August 2026', contact: 'Site A: call us' }]);
    expect(t).toContain('Current rent: £95 per month');
    expect(t).toContain('New rent: £104 per month');
    expect(t).toContain('Effective date: 1 August 2026');
    expect(t).toContain('Site A: call us');
  });
  it('without approved value points every letter is plain and nothing is tested', async () => {
    await setup({ n: 2 });
    await run(START, c => W.saveValuePoints(c, ['24/7 CCTV', 'On-site manager']));
    await noticed();
    const ns = await run(SEND, c => c.o.tx.select().from(s.notice));
    expect(ns.every(n => n.style === 'plain' && !n.styleRandomized)).toBe(true);
    expect(body().join()).not.toContain('CCTV');
  });
  it('with approved points: a balanced, seeded 50/50 split; value letters show the points and a true market line', async () => {
    await setup({ n: 8 });
    await run(START, async c => { await W.saveValuePoints(c, ['24/7 CCTV', 'On-site manager on weekdays']); await W.approveValuePoints(c); });
    await noticed();
    const ns = await run(SEND, c => c.o.tx.select().from(s.notice));
    expect(ns.every(n => n.styleRandomized)).toBe(true);
    expect(ns.filter(n => n.style === 'value')).toHaveLength(4);
    const value = mailer.sent.filter(m => m.body.includes('A reminder of what you get with us'));
    expect(value).toHaveLength(4);
    expect(value[0]!.body).toContain('• 24/7 CCTV');
    expect(value[0]!.body).toContain('New customers currently pay £129 per month for the same size of unit.');
    expect(mailer.sent.filter(m => !m.body.includes('CCTV')).every(m => !m.body.includes('New customers'))).toBe(true);
    // Stored on the notice, so a retry never changes a tenant's style.
    expect(new Set(ns.map(n => n.styleStratum)).size).toBe(1);
  });
  it('the market line is hidden when it is not true', async () => {
    await setup({ n: 1 });
    await run(START, async c => { await W.saveValuePoints(c, ['24/7 CCTV', 'On-site manager']); await W.approveValuePoints(c); await W.setNoticeStyleMode(c, 'value'); });
    await start(); await approveAll();
    // Street rate drops to the new rent before the letter goes.
    await run(START, c => c.o.tx.update(s.unitType).set({ streetRate: 10400 }));
    await W.sendDueNotices(db, org, mailer, SEND);
    expect(body()[0]).toContain('• 24/7 CCTV');
    expect(body()[0]).not.toContain('New customers');
  });
  it('editing value points needs approving again; only owners manage them', async () => {
    await setup({ n: 1 });
    await run(START, async c => { await W.saveValuePoints(c, ['24/7 CCTV', 'On-site manager']); await W.approveValuePoints(c); });
    await run(START, c => W.saveValuePoints(c, ['24/7 CCTV', 'Free parking']));
    expect((await run(START, c => W.valuePoints(c))).every(p => !p.approved)).toBe(true);
    expect(await code(run(START, c => W.setNoticeStyleMode(c, 'value')))).toBe('NOT_READY');
    expect(await code(run(START, c => W.saveValuePoints(c, ['x y z', 'a b c']), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
    expect(await code(run(START, c => W.saveValuePoints(c, ['Only £5 parking', 'CCTV'])))).toBe('INVALID');
  });
});

describe('street rates', () => {
  const streets = () => run(START, c => c.o.tx.select().from(s.streetRecommendation));
  it('nothing is suggested until the owner switches it on; then default limits of ±15% are set', async () => {
    await setup({ n: 4 });
    expect(await run(START, c => W.startStreetPlan(c, 'manual'))).toBeNull();
    expect(await run(START, c => W.enableStreetPricing(c))).toBe(1);
    expect(await run(START, c => c.o.tx.select().from(s.streetRateLimit))).toMatchObject([{ min: 10965, max: 14835, source: 'default' }]);
    expect(await code(run(START, c => W.enableStreetPricing(c), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
  });
  it('a full unit type gets a rise within the weekly limit, which waits for approval, once a week', async () => {
    await setup({ n: 4 });
    await run(START, c => W.enableStreetPricing(c));
    expect(await run(START, c => W.startStreetPlan(c, 'schedule'))).toEqual({ created: 1, period: '2026-W25' });
    expect(await run(START, c => W.startStreetPlan(c, 'schedule'))).toEqual({ created: 0, period: '2026-W25' });
    const [r] = await streets();
    expect(r).toMatchObject({ status: 'pending_approval', currentRate: 12900, proposedRate: 13200, deltaBp: 232, reasons: ['HIGH_OCCUPANCY'] });
    expect(r!.explanation).toMatch(/^10×10 at Site A: raise the new-customer price from £129 to £132 \(2\.3%\), because it is nearly full\. It is 100% full\.$/);
  });
  it('approved changes go through the connector, update the rate, and are recorded; rejected ones do nothing', async () => {
    await setup({ n: 4 });
    await run(START, async c => { await W.enableStreetPricing(c); await W.startStreetPlan(c, 'manual'); });
    const [r] = await streets();
    expect(await run(START, c => W.decideStreet(c, [r!.id], true))).toBe(1);
    expect(await run(START, c => W.decideStreet(c, [r!.id], false))).toBe(0);
    expect(await W.applyStreetDue(db, org, conn, START)).toEqual({ applied: 1, manual: 0, failed: 0, stale: 0 });
    expect([...conn.streetWrites.values()]).toEqual([{ siteId: 'A', unitType: '10×10', newRate: 13200 }]);
    expect((await run(START, c => c.o.tx.select().from(s.unitType)))[0]!.streetRate).toBe(13200);
    expect(await run(START, c => c.o.tx.select().from(s.streetRateChange))).toMatchObject([{ oldRate: 12900, newRate: 13200, source: 'this_product' }]);
    expect(await W.applyStreetDue(db, org, conn, START)).toEqual({ applied: 0, manual: 0, failed: 0, stale: 0 });
  });
  it('read-only systems get a task; a rate changed in the operator\'s system meanwhile is left alone', async () => {
    await setup({ n: 4 }); conn = new MockConnector(conn.data, false);
    await run(START, async c => { await W.enableStreetPricing(c); await W.startStreetPlan(c, 'manual'); await W.decideStreet(c, (await c.o.tx.select().from(s.streetRecommendation)).map(x => x.id), true); });
    expect((await W.applyStreetDue(db, org, conn, START)).manual).toBe(1);
    expect((await tasks()).map(t => t.kind)).toEqual(['street_rate']);
    const [r] = await streets();
    await run(START, c => W.confirmStreetApplied(c, r!.id));
    expect((await streets())[0]!.status).toBe('applied');
    // A second plan, then the rate changes in the operator's own system before applying.
    await run(plus(START, 7), async c => { await W.startStreetPlan(c, 'manual'); await W.decideStreet(c, (await c.o.tx.select().from(s.streetRecommendation).where(eq(s.streetRecommendation.status, 'pending_approval'))).map(x => x.id), true); });
    await run(plus(START, 7), c => W.importData(c, { types: [{ siteId: 'A', label: '10×10', streetRate: 14000, area: null }], dataAsOf: plus(START, 7) }));
    expect((await W.applyStreetDue(db, org, conn, plus(START, 7))).stale).toBe(1);
    expect(await run(START, c => c.o.tx.select().from(s.streetRateChange))).toEqual(expect.arrayContaining([expect.objectContaining({ oldRate: 13200, newRate: 14000, source: 'imported' })]));
  });
  it('imports record when a unit\'s status changed and snapshot occupancy each day', async () => {
    await setup({ n: 4 });
    const later = plus(START, 10);
    await run(later, c => W.importData(c, { units: [{ siteId: 'A', unitId: '200', label: 'Unit 200 (10×10)', unitType: '10×10', status: 'vacant' }], dataAsOf: later }));
    const u = await run(later, c => c.o.tx.select().from(s.unit));
    expect(u.find(x => x.externalId === '200')!.statusSince).toBe('2026-06-25');
    expect(u.find(x => x.externalId === '201')!.statusSince).toBeNull();
    const snaps = await run(later, c => c.o.tx.select().from(s.occupancySnapshot));
    expect(snaps.map(x => [x.day, x.occupied, x.rentable]).sort()).toEqual([['2026-06-15', 4, 4], ['2026-06-25', 3, 4]]);
    const sig = await run(plus(START, 40), c => W.streetSignals(c));
    expect(sig[0]).toMatchObject({ occupied: 3, rentable: 4, avgDaysVacant: 30, before: { occupied: 3, rentable: 4 } });
    expect((await run(plus(START, 70), c => W.streetSignals(c)))[0]).toMatchObject({ before: null, avgDaysVacant: 60 });
  });
  it('compares occupancy after a change with unit types that did not change, after 28 days', async () => {
    await setup({ n: 4 });
    await run(START, c => W.importData(c, { types: [{ siteId: 'A', label: '5×5', streetRate: 4500, area: null }], units: [0, 1, 2, 3].map(i => ({ siteId: 'A', unitId: `S${i}`, label: `Unit S${i} (5×5)`, unitType: '5×5', status: 'occupied' as const })), dataAsOf: START }));
    await run(START, async c => { await W.enableStreetPricing(c); await W.startStreetPlan(c, 'manual'); });
    const big = (await streets()).find(x => x.currentRate === 12900)!;
    await run(START, c => W.decideStreet(c, [big.id], true));
    await W.applyStreetDue(db, org, conn, START);
    expect(await run(plus(START, 20), c => W.streetComparison(c))).toEqual([]); // not 28 days yet
    const after = plus(START, 29);
    await run(after, c => W.importData(c, { units: [{ siteId: 'A', unitId: '200', label: 'Unit 200 (10×10)', unitType: '10×10', status: 'vacant' }], dataAsOf: after }));
    const [cmp] = await run(after, c => W.streetComparison(c));
    expect(cmp).toMatchObject({ label: '10×10', change: 300, thisDeltaPts: -25, othersDeltaPts: 0, matched: 1 });
  });
});

describe('retention offers', () => {
  const LINKS = { baseUrl: 'https://app.example.test', secret: 'test-secret' };
  const offers = () => run(SEND, async c => (await c.o.tx.select().from(s.retentionOffer)).sort((a, b) => (a.leaseId < b.leaseId ? -1 : 1)));
  const highRisk = () => run(SEND, c => c.o.tx.update(s.recommendation).set({ riskBand: 'high' }));
  const prepay = () => run(SEND, c => W.setOfferSettings(c, { enabled: true, prepayMonths: 6, prepayKeepPct: 50, moveEnabled: false }));
  const offered = async () => (await offers()).filter(o => o.group === 'offered');

  it('are off until the owner sets them up, and the prepay terms have no default', async () => {
    await setup({ n: 4 }); await noticed(); await highRisk();
    expect(await run(SEND, c => W.createOffers(c))).toBe(0);
    expect(await code(run(SEND, c => W.setOfferSettings(c, { enabled: true, prepayMonths: 6, prepayKeepPct: null, moveEnabled: false })))).toBe('INVALID');
    expect(await code(run(SEND, c => W.setOfferSettings(c, { enabled: true, prepayMonths: null, prepayKeepPct: null, moveEnabled: false })))).toBe('INVALID');
    expect(await code(run(SEND, c => W.setOfferSettings(c, { enabled: true, prepayMonths: 6, prepayKeepPct: 50, moveEnabled: false }), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
  });
  it('only medium- and high-risk tenants; half get an offer at random, by email with a signed link', async () => {
    await setup({ n: 4 }); await noticed(); await prepay();
    expect(await run(SEND, c => W.createOffers(c))).toBe(0); // all low risk
    await highRisk();
    expect(await W.sendDueOffers(db, org, mailer, LINKS, SEND)).toEqual({ sent: 2, failed: 0 });
    const all = await offers();
    expect(all.map(o => o.group).sort()).toEqual(['not_offered', 'not_offered', 'offered', 'offered']);
    const [rec] = await recs();
    expect(all[0]!.options).toEqual([{ kind: 'prepay', months: 6, newRent: 9500 + Math.floor((rec!.proposedRent - 9500) / 200) * 100, upfront: 6 * (9500 + Math.floor((rec!.proposedRent - 9500) / 200) * 100) }]);
    const mail = mailer.sent.filter(m => m.idempotencyKey.startsWith('offer:'));
    expect(mail).toHaveLength(2);
    expect(mail[0]!.body).toMatch(/Option 1: pay 6 months in advance/);
    expect(mail[0]!.body).toMatch(/If you don't choose an option, the new rent in our letter stands/);
    expect(mail[0]!.body).not.toMatch(/Secret Name/);
    const token = /\/offer\/(\S+)/.exec(mail[0]!.body)![1]!;
    expect(W.readOfferToken(LINKS.secret, token)).toEqual({ orgId: org, offerId: expect.any(String) });
    expect(W.readOfferToken('other-secret', token)).toBeNull();
    expect(W.readOfferToken(LINKS.secret, token.slice(0, -1) + (token.endsWith('A') ? 'B' : 'A'))).toBeNull();
    expect(await W.sendDueOffers(db, org, mailer, LINKS, SEND)).toEqual({ sent: 0, failed: 0 });
  });
  it('accepting makes a task and changes nothing; the owner confirms, the smaller increase replaces the original, and a letter goes out', async () => {
    await setup({ n: 4 }); await noticed(); await highRisk(); await prepay();
    await W.sendDueOffers(db, org, mailer, LINKS, SEND);
    const [o] = await offered();
    const before = (await recs()).find(r => r.id === o!.recommendationId)!;
    expect(await run(SEND, c => W.acceptOffer(c, o!.id, 'move'))).toBe('closed'); // not an option here
    expect(await run(SEND, c => W.acceptOffer(c, o!.id, 'prepay'))).toBe('accepted');
    expect(await run(SEND, c => W.acceptOffer(c, o!.id, 'prepay'))).toBe('already');
    expect((await tasks()).filter(t => t.kind === 'offer')).toHaveLength(1);
    expect((await recs()).find(r => r.id === before.id)!.proposedRent).toBe(before.proposedRent);
    expect(await code(run(SEND, c => W.confirmOffer(c, o!.id, true), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
    await run(SEND, c => W.confirmOffer(c, o!.id, true));
    const after = (await recs()).find(r => r.id === before.id)!;
    expect(after).toMatchObject({ status: 'notice_sent', proposedRent: o!.options[0]!.newRent, editedFromRent: before.proposedRent, delta: o!.options[0]!.newRent - 9500 });
    const [letter] = await run(SEND, c => c.o.tx.select().from(s.notice).where(eq(s.notice.kind, 'offer_confirmation')));
    expect(letter).toMatchObject({ status: 'queued', channel: 'email' });
    expect(letter!.body).toMatch(/^Hello\n\nThank you for paying 6 months in advance\. Your new rent for Unit .* will be £\d+ per month from 1 August 2026, instead of £\d+ as in our earlier letter\./);
    expect(letter!.body).toMatch(/REQUIRED WORDING/);
    expect((await offers()).find(x => x.id === o!.id)!.status).toBe('confirmed');
    expect((await tasks()).find(t => t.kind === 'offer')!.status).toBe('done');
    expect(await code(run(SEND, c => W.confirmOffer(c, o!.id, true)))).toBe('CONFLICT');
  });
  it('a move cancels the increase with a letter; "didn\'t happen" keeps it with a letter', async () => {
    await setup({ n: 4 }); await noticed(); await highRisk();
    await run(SEND, c => W.importData(c, { types: [{ siteId: 'A', label: '5×5', streetRate: 5000, area: null }], units: [{ siteId: 'A', unitId: '900', label: 'Unit 900 (5×5)', unitType: '5×5', status: 'vacant' }], dataAsOf: SEND }));
    await run(SEND, c => W.setOfferSettings(c, { enabled: true, prepayMonths: null, prepayKeepPct: null, moveEnabled: true }));
    await W.sendDueOffers(db, org, mailer, LINKS, SEND);
    const [a, b] = await offered();
    expect(a!.options).toEqual([{ kind: 'move', unitTypeId: expect.any(String), label: '5×5', newRent: 5000 }]);
    await run(SEND, async c => { await W.acceptOffer(c, a!.id, 'move'); await W.acceptOffer(c, b!.id, 'move'); });
    await run(SEND, async c => { await W.confirmOffer(c, a!.id, true); await W.confirmOffer(c, b!.id, false); });
    const rs = await recs();
    expect(rs.find(r => r.id === a!.recommendationId)).toMatchObject({ status: 'invalidated', statusReason: 'MOVED_TO_SMALLER_UNIT' });
    expect(rs.find(r => r.id === b!.recommendationId)!.status).toBe('notice_sent');
    const letters = (await run(SEND, c => c.o.tx.select().from(s.notice).where(eq(s.notice.kind, 'offer_confirmation')))).map(n => n.body);
    expect(letters.some(x => /you are moving to a 5×5 unit at £50 per month\. The rent increase for Unit .* will not go ahead/.test(x))).toBe(true);
    expect(letters.some(x => /We didn't complete the option you chose, so the new rent in our earlier letter stands/.test(x))).toBe(true);
    expect((await offers()).filter(o => o.group === 'offered').map(o => o.status).sort()).toEqual(['confirmed', 'not_taken']);
  });
  it('closes a week before the new rent starts; a stopped increase withdraws its offer', async () => {
    await setup({ n: 4 }); await noticed(); await highRisk(); await prepay();
    await W.sendDueOffers(db, org, mailer, LINKS, SEND);
    const [a, b] = await offered();
    expect(a!.closesOn).toBe('2026-07-25');
    await run(SEND, async c => { const [r] = await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.id, b!.recommendationId)); await W.transition(c, r!, 'invalidated', { statusReason: 'BOUNCED' }); });
    expect(await run(new Date('2026-07-26T10:00:00Z'), c => W.acceptOffer(c, a!.id, 'prepay'))).toBe('closed');
    expect(await run(new Date('2026-07-26T10:00:00Z'), c => W.expireOffers(c))).toBe(2);
    expect((await offered()).map(o => o.status).sort()).toEqual(['expired', 'withdrawn']);
  });
  it('compares move-outs at 90 days for everyone assigned, offered or not', async () => {
    await setup({ n: 4 }); await noticed(); await highRisk(); await prepay();
    await W.sendDueOffers(db, org, mailer, LINKS, SEND);
    const r = await run(SEND, c => W.offerResults(c));
    expect(r.groups).toEqual({ offered: 2, notOffered: 2 });
    expect(r.analysis.status).toBe('not_enough_data');
    expect(r.counts.sent).toBe(2);
  });
});

describe('competitor prices (D45-D46)', () => {
  const typeId = () => run(START, async c => (await c.o.tx.select().from(s.unitType))[0]!.id);
  const add = (o: Partial<W.CompetitorInput> = {}, actor: W.Actor = owner) => typeId().then(unitTypeId => run(START, c => W.addCompetitorPrice(c, { unitTypeId, competitor: 'Other Store', price: 9000, seenOn: '2026-06-10', source: 'their website', ...o }), actor));
  it('need a source and a date seen; viewers cannot add; prices are this organization\'s alone', async () => {
    await setup({ n: 4 });
    expect(await code(add({ source: ' ' }))).toBe('INVALID');
    expect(await code(add({ seenOn: '2026-06-16' }))).toBe('INVALID');
    expect(await code(add({ price: 0 }))).toBe('INVALID');
    expect(await code(add({}, { kind: 'user', userId: 'viewer' }))).toBe('FORBIDDEN');
    expect(await code(add({}, { kind: 'user', userId: 'manager' }))).toBe('OK');
    const other = await W.createOrganization(db, { name: 'Other', currency: 'GBP', locale: 'en-GB', ownerUserId: 'stranger' });
    expect(await withOrg(db, other, o => o.tx.select().from(s.competitorPrice))).toEqual([]);
  });
  it('a CSV is all or nothing, and never guesses a size', async () => {
    await setup({ n: 4 });
    const row = { siteId: 'A', unitType: '10×10', competitor: 'X', description: '', price: 9900, seenOn: '2026-06-01', source: 'phone call' };
    expect(await run(START, c => W.importCompetitorPrices(c, [row, { ...row, unitType: '5×5' }]))).toEqual({ added: 0, errors: [{ row: 3, message: 'No size "5×5" at site "A"' }] });
    expect(await run(START, c => W.importCompetitorPrices(c, [row, { ...row, price: 10500 }]))).toEqual({ added: 2, errors: [] });
    expect((await run(START, c => W.listCompetitorPrices(c))).map(x => x.p.via)).toEqual(['csv', 'csv']);
  });
  it('nudge the street-rate suggestion inside the same limits, and only while fresh', async () => {
    await setup({ n: 4 });
    await add({ price: 10000 });
    await run(START, async c => { await W.enableStreetPricing(c); await W.startStreetPlan(c, 'manual'); });
    expect((await run(START, c => c.o.tx.select().from(s.streetRecommendation)))[0]).toMatchObject({ proposedRate: 13100, reasons: ['HIGH_OCCUPANCY', 'ABOVE_COMPETITORS'] });
    // 61 days later the price no longer counts.
    await run(plus(START, 56), c => W.startStreetPlan(c, 'manual'));
    const later = (await run(START, c => c.o.tx.select().from(s.streetRecommendation))).filter(r => r.status === 'pending_approval');
    expect(later[0]!.reasons).not.toContain('ABOVE_COMPETITORS');
  });
  it('flag an increase above the cheapest fresh price without changing it', async () => {
    await setup({ n: 4 });
    await start();
    const before = await recs();
    await add({ price: before[0]!.proposedRent - 100, competitor: 'Cheap Co' });
    const flags = await run(START, c => W.competitorFlags(c, before));
    expect(flags.size).toBe(4);
    expect([...flags.values()][0]).toMatchObject({ competitor: 'Cheap Co', price: before[0]!.proposedRent - 100 });
    expect((await recs()).map(r => r.proposedRent)).toEqual(before.map(r => r.proposedRent));
  });
});

describe('collections (D47-D49)', () => {
  const late = (i: number): Partial<LeaseRow> => (i < 2 ? { balanceDue: 9500, pastDueSince: '2026-06-05' } : {});
  const wording = () => run(START, c => W.saveTemplate(c, { ...TEMPLATE, kind: 'reminder', subject: 'A reminder about your payment', requiredWording: '' }));
  const switchOn = (days = [3, 10]) => run(START, c => W.setCollectionsSettings(c, { enabled: true, days }));
  const reminders = () => run(START, c => c.o.tx.select().from(s.paymentReminder).orderBy(s.paymentReminder.leaseId));
  const send = (now = START) => W.sendDueReminders(db, org, mailer, now);
  const approveReminders = (now = START) => run(now, async c => W.decideReminders(c, (await c.o.tx.select().from(s.paymentReminder)).map(r => r.id), true));

  it('is off until the owner sets the days and saves the wording', async () => {
    await setup({ n: 4, over: late });
    expect(await send()).toEqual({ created: 0, sent: 0, failed: 0 });
    expect(await code(switchOn())).toBe('INVALID'); // no wording yet
    await wording();
    expect(await code(run(START, c => W.setCollectionsSettings(c, { enabled: true, days: null })))).toBe('INVALID');
    expect(await code(switchOn([10, 3]))).toBe('INVALID');
    expect(await code(run(START, c => W.setCollectionsSettings(c, { enabled: true, days: [3] }), { kind: 'user', userId: 'manager' }))).toBe('FORBIDDEN');
    expect(await code(switchOn())).toBe('OK');
  });
  it('suggests reminders, sends nothing until approved, then sends neutral wording with today\'s balance', async () => {
    await setup({ n: 4, over: late }); await wording(); await switchOn();
    expect(await send()).toEqual({ created: 2, sent: 0, failed: 0 });
    expect((await reminders()).map(r => [r.status, r.dayMark])).toEqual([['pending_approval', 10], ['pending_approval', 10]]);
    expect(mailer.sent).toEqual([]);
    expect(await approveReminders()).toBe(2);
    expect(await send()).toEqual({ created: 0, sent: 2, failed: 0 });
    const first = mailer.sent.find(m => m.to === 't0@example.test')!;
    expect(first).toMatchObject({ subject: 'A reminder about your payment', idempotencyKey: expect.stringMatching(/^reminder:/) });
    expect(first.body).toContain('Our records show £95 unpaid for Unit 200 (10×10), Site A, due since 5 June 2026.');
    expect(first.body).not.toMatch(/Secret Name|fee|lien|auction/i);
    // Running again sends nothing more for the same day-mark.
    expect(await send()).toEqual({ created: 0, sent: 0, failed: 0 });
  });
  it('a tenant with two late units gets one email listing both', async () => {
    await setup({ n: 4, over: i => ({ ...late(i), ...(i === 1 ? { tenantId: 'T0', email: 't0@example.test' } : {}) }) }); await wording(); await switchOn();
    await send(); await approveReminders();
    expect(await send()).toEqual({ created: 0, sent: 2, failed: 0 });
    expect(mailer.sent).toHaveLength(1);
    expect(mailer.sent[0]!.body).toContain('Our records show these amounts unpaid:\n- £95 for Unit 200 (10×10), Site A, due since 5 June 2026\n- £95 for Unit 201');
    expect((await reminders()).map(r => r.status)).toEqual(['sent', 'sent']);
  });
  it('re-checks right before sending: a paid balance or stale data cancels it', async () => {
    await setup({ n: 4, over: late }); await wording(); await switchOn();
    await send(); await approveReminders();
    // Tenant 0 paid: the next import shows no balance.
    await imp(START, leases.map((l, i) => (i === 0 ? { ...l, balanceDue: null, pastDueSince: null } : l)));
    expect(await send()).toEqual({ created: 0, sent: 1, failed: 0 });
    expect((await reminders()).map(r => [r.status, r.statusReason]).sort()).toEqual([['cancelled', 'PAID_OR_CHANGED'], ['sent', null]]);
    // Stale data: a new day-mark is never even suggested.
    await run(START, c => W.setCollectionsSettings(c, { enabled: true, days: [3, 10, 20] }));
    expect((await send(plus(START, 12))).created).toBe(0);
    expect((await run(plus(START, 12), c => W.whoIsBehind(c))).map(b => b.hold)).toEqual(['STALE_DATA']);
  });
  it('skips excluded tenants and those without email, and says why', async () => {
    await setup({ n: 4, over: i => ({ ...late(i), ...(i === 1 ? { email: null } : {}) }) }); await wording();
    await run(START, async c => W.updateSettings(c, { excluded_tenant_ids: [(await c.o.tx.select().from(s.tenant).where(eq(s.tenant.externalId, 'T0')))[0]!.id] }));
    await switchOn();
    expect((await send()).created).toBe(0);
    expect((await run(START, c => W.whoIsBehind(c))).map(b => [b.unit, b.hold])).toEqual([['200', 'EXCLUDED'], ['201', 'NO_EMAIL']]);
  });
  it('shadow mode makes drafts that can\'t be approved; waiting ones expire; switching off cancels', async () => {
    await setup({ n: 4, over: late, mode: 'shadow' }); await wording(); await switchOn();
    await send();
    expect((await reminders()).map(r => r.status)).toEqual(['draft', 'draft']);
    expect(await approveReminders()).toBe(0);
    await run(START, c => W.setCollectionsSettings(c, { enabled: false, days: [3, 10] }));
    expect((await reminders()).map(r => r.statusReason)).toEqual(['OFF', 'OFF']);
  });
  it('waiting reminders expire after 3 days', async () => {
    await setup({ n: 4, over: late }); await wording(); await switchOn();
    await send();
    await imp(plus(START, 3));
    await send(plus(START, 3));
    expect((await reminders()).map(r => r.status)).toEqual(['expired', 'expired']);
    expect(await approveReminders(plus(START, 3))).toBe(0);
  });
});
