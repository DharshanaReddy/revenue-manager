import { eq, inArray } from 'drizzle-orm';
import { checkEdit, DEFAULT_VACANCY_MONTHS, expectedNet12m, floorNonNegative, formatMoney, localDate, moveOutProbability, noticeSendAt, ratio } from '@stowly/core';
import { lockOrg, s } from '@stowly/db';
import { actorId, getOrg, log, requireRole, transition, WorkflowError, type Ctx, type Rec } from './base.ts';
import { loadSettings } from './setup.ts';
import { cancelOrCorrect } from './revert.ts';

async function load(c: Ctx, ids: string[]): Promise<Rec[]> {
  const rows = ids.length ? await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.id, ids)) : [];
  if (rows.length !== new Set(ids).size) throw new WorkflowError('NOT_FOUND', 'Recommendation not found');
  return rows;
}
async function ready(c: Ctx, rec: Rec): Promise<Date> {
  const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, rec.siteId));
  const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.id, rec.runId));
  if (run!.mode === 'shadow') throw new WorkflowError('NOT_READY', 'Shadow mode: nothing can be approved');
  if (run!.expiresAt <= c.now) throw new WorkflowError('CONFLICT', 'This plan has expired');
  if (!site!.noticeConfirmedAt || !site!.noticeDays) throw new WorkflowError('NOT_READY', `Confirm the notice period for ${site!.name} first`);
  return noticeSendAt(c.now, site!.timeZone);
}
async function gate(c: Ctx): Promise<void> {
  await requireRole(c, 'manager');
  const org = await getOrg(c);
  if (org.paused) throw new WorkflowError('PAUSED', 'The Revenue Manager is paused');
  if ((await loadSettings(c)).org.mode === 'shadow') throw new WorkflowError('NOT_READY', 'Shadow mode: nothing can be approved');
}
const DECIDED = new Set(['approved', 'edited']);

export interface DecisionResult { changed: string[]; alreadyDone: string[]; refused: { id: string; status: string }[] }
/** Safe to repeat: items already approved are reported, not approved twice. */
export async function approve(c: Ctx, ids: string[]): Promise<DecisionResult> {
  await gate(c);
  const out: DecisionResult = { changed: [], alreadyDone: [], refused: [] };
  for (const rec of await load(c, ids)) {
    if (DECIDED.has(rec.status)) out.alreadyDone.push(rec.id);
    else if (rec.status !== 'pending_approval') out.refused.push({ id: rec.id, status: rec.status });
    else {
      await transition(c, rec, 'approved', { noticeScheduledAt: await ready(c, rec), decidedBy: actorId(c.actor), decidedAt: c.now });
      out.changed.push(rec.id);
    }
  }
  return out;
}
export async function reject(c: Ctx, ids: string[], reason?: string): Promise<DecisionResult> {
  await gate(c);
  const out: DecisionResult = { changed: [], alreadyDone: [], refused: [] };
  for (const rec of await load(c, ids)) {
    if (rec.status === 'rejected') out.alreadyDone.push(rec.id);
    else if (rec.status !== 'pending_approval') out.refused.push({ id: rec.id, status: rec.status });
    else { await transition(c, rec, 'rejected', { statusReason: reason ?? null, decidedBy: actorId(c.actor), decidedAt: c.now }); out.changed.push(rec.id); }
  }
  return out;
}
export async function editAmount(c: Ctx, id: string, newRent: number): Promise<Rec> {
  await gate(c);
  const [rec] = await load(c, [id]);
  if (rec!.status === 'edited' && rec!.proposedRent === newRent) return rec!;
  if (rec!.status !== 'pending_approval') throw new WorkflowError('CONFLICT', `This increase is already ${rec!.status}`);
  const org = await getOrg(c), settings = (await loadSettings(c)).forSite(rec!.siteId);
  const [lease] = await c.o.tx.select().from(s.lease).where(eq(s.lease.id, rec!.leaseId));
  const [unit] = await c.o.tx.select().from(s.unit).where(eq(s.unit.id, rec!.unitId));
  const [type] = await c.o.tx.select().from(s.unitType).where(eq(s.unitType.id, unit!.unitTypeId));
  if (lease!.currentRent !== rec!.currentRent || type!.streetRate === null) throw new WorkflowError('CONFLICT', 'The rent or street rate has changed since this plan; run a new one');
  const check = checkEdit(rec!.currentRent, type!.streetRate, newRent, settings);
  if (!check.ok) {
    const max = formatMoney(check.maxAllowed, org.currency, org.locale);
    throw new WorkflowError('INVALID', check.code === 'ABOVE_CAP' ? `That is above your limit. The most allowed is ${max}.` : 'The new rent must be above the current rent', check);
  }
  const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.id, rec!.runId));
  const delta = newRent - rec!.currentRent, p = moveOutProbability({ riskBand: rec!.riskBand, delta, currentRent: rec!.currentRent }, run!.moveOutTable);
  return transition(c, rec!, 'edited', {
    proposedRent: newRent, editedFromRent: rec!.proposedRent, delta, deltaBp: floorNonNegative(ratio(delta * 10_000, rec!.currentRent)), expectedMoveOutProb: p,
    expectedNet12m: expectedNet12m({ delta, currentRent: rec!.currentRent, p, vacancyMonths: DEFAULT_VACANCY_MONTHS }),
    noticeScheduledAt: await ready(c, rec!), decidedBy: actorId(c.actor), decidedAt: c.now,
  });
}

/** D20: immediate, no confirmation. Unsent notices stop; noticed increases are held rather than cancelled. */
export async function pause(c: Ctx): Promise<{ held: number; noticedHeld: number }> {
  await requireRole(c, 'manager');
  await lockOrg(c.o, 'run');
  const org = await getOrg(c);
  if (!org.paused) { await c.o.tx.update(s.organization).set({ paused: true }); await log(c, 'organization.paused', 'organization', c.o.orgId); }
  const rows = await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.status, ['approved', 'edited', 'awaiting_mail_confirmation', 'notice_sent', 'awaiting_manual_apply']));
  let noticedHeld = 0;
  for (const r of rows) {
    if (r.status === 'notice_sent' || r.status === 'awaiting_manual_apply') noticedHeld++;
    await transition(c, r, 'held', { heldFrom: r.status });
  }
  return { held: rows.length, noticedHeld };
}
/** Items whose effective date passed while held need a new notice, so they are invalidated instead of backdated. */
export async function resume(c: Ctx, held: 'keep' | 'cancel'): Promise<{ resumed: number; invalidated: number; cancelled: number }> {
  await requireRole(c, 'manager');
  const out = { resumed: 0, invalidated: 0, cancelled: 0 };
  await c.o.tx.update(s.organization).set({ paused: false });
  await log(c, 'organization.resumed', 'organization', c.o.orgId, undefined, { held });
  for (const r of await c.o.tx.select().from(s.recommendation).where(eq(s.recommendation.status, 'held'))) {
    const [site] = await c.o.tx.select().from(s.site).where(eq(s.site.id, r.siteId));
    const from = r.heldFrom!;
    if (held === 'cancel') { await cancelOrCorrect(c, r, from); out.cancelled++; }
    else if (from === 'notice_sent' && r.effectiveDate! < localDate(c.now, site!.timeZone)) { await transition(c, r, 'invalidated', { statusReason: 'NEW_NOTICE_REQUIRED', heldFrom: null }); out.invalidated++; }
    else {
      await transition(c, r, from, { heldFrom: null, ...(from === 'approved' || from === 'edited' ? { noticeScheduledAt: noticeSendAt(c.now, site!.timeZone) } : {}) });
      out.resumed++;
    }
  }
  return out;
}
