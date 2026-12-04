import { and, asc, eq, inArray } from 'drizzle-orm';
import { analyzeNoticeStyles, assignStyle, checkValuePoint, type NoticeStyle, type StyleAnalysis } from '@stowly/core';
import { s } from '@stowly/db';
import { actorId, log, requireRole, WorkflowError, type Ctx, type Rec } from './base.ts';
import { loadSettings, updateSettings } from './setup.ts';

export const MIN_POINTS = 2, MAX_POINTS = 4;

/** Owner only. Replaces the list; any change needs approving again before it reaches a tenant. */
export async function saveValuePoints(c: Ctx, texts: string[]): Promise<void> {
  await requireRole(c, 'owner');
  const clean = texts.map(t => t.trim()).filter(Boolean);
  if (clean.length > MAX_POINTS) throw new WorkflowError('INVALID', `Use at most ${MAX_POINTS} points`);
  for (const t of clean) { const e = checkValuePoint(t); if (e) throw new WorkflowError('INVALID', `"${t.slice(0, 40)}": ${e}`); }
  await c.o.tx.delete(s.valuePoint);
  if (clean.length) await c.o.tx.insert(s.valuePoint).values(clean.map((text, i) => ({ orgId: c.o.orgId, text, position: i, createdBy: actorId(c.actor), createdAt: c.now })));
  await log(c, 'value_points.saved', 'value_point', c.o.orgId, undefined, { count: clean.length });
}
/** Owner only: confirms the points are true and may go in notices. */
export async function approveValuePoints(c: Ctx): Promise<number> {
  await requireRole(c, 'owner');
  const pts = await c.o.tx.select().from(s.valuePoint);
  if (pts.length < MIN_POINTS) throw new WorkflowError('INVALID', `Add at least ${MIN_POINTS} points first`);
  await c.o.tx.update(s.valuePoint).set({ approved: true, approvedBy: actorId(c.actor), approvedAt: c.now });
  await log(c, 'value_points.approved', 'value_point', c.o.orgId, undefined, { count: pts.length });
  return pts.length;
}
export async function valuePoints(c: Ctx): Promise<{ text: string; approved: boolean }[]> {
  return (await c.o.tx.select().from(s.valuePoint).orderBy(asc(s.valuePoint.position))).map(p => ({ text: p.text, approved: p.approved }));
}
const approvedPoints = async (c: Ctx) => { const p = await valuePoints(c); return p.length >= MIN_POINTS && p.every(x => x.approved) ? p.map(x => x.text) : []; };

/**
 * The style for a new notice (D36). Experiment: stratified 50/50 by site and risk band, seeded by the plan,
 * but only once there are approved value points; until then every notice is Plain and not part of the test.
 */
export async function chooseStyle(c: Ctx, recs: Rec[]): Promise<{ style: NoticeStyle; styleRandomized: boolean; styleStratum: string | null }> {
  const mode = (await loadSettings(c)).org.notice_style_mode;
  const points = await approvedPoints(c);
  if (!points.length || mode === 'plain') return { style: 'plain', styleRandomized: false, styleStratum: null };
  if (mode === 'value') return { style: 'value', styleRandomized: false, styleStratum: null };
  const first = recs[0]!;
  const band = recs.some(r => r.riskBand === 'high') ? 'high' : recs.some(r => r.riskBand === 'medium') ? 'medium' : 'low';
  const stratum = `${first.siteId}|${band}`;
  const so = await c.o.tx.select({ style: s.notice.style }).from(s.notice).where(and(eq(s.notice.styleRandomized, true), eq(s.notice.styleStratum, stratum)));
  const counts = { plain: so.filter(x => x.style === 'plain').length, value: so.filter(x => x.style === 'value').length };
  const [run] = await c.o.tx.select({ seed: s.run.seed }).from(s.run).where(eq(s.run.id, first.runId));
  const [tenant] = await c.o.tx.select({ ext: s.tenant.externalId }).from(s.tenant).where(eq(s.tenant.id, first.tenantId));
  return { style: assignStyle(counts, `${run?.seed ?? ''}:${tenant?.ext ?? first.tenantId}`), styleRandomized: true, styleStratum: stratum };
}
/** What a value-framed notice adds, or nothing for plain. */
export async function styleExtras(c: Ctx, style: NoticeStyle): Promise<{ points: string[] } | undefined> {
  if (style !== 'value') return undefined;
  const points = await approvedPoints(c);
  return points.length ? { points } : undefined;
}

/** At 90 days: move-out rates by style among randomly assigned notices. A tenant counts as moved out if any of their units was given up. */
export async function noticeStyleResults(c: Ctx): Promise<StyleAnalysis> {
  await requireRole(c, 'viewer');
  const notices = await c.o.tx.select().from(s.notice).where(and(eq(s.notice.styleRandomized, true), eq(s.notice.kind, 'increase'), inArray(s.notice.status, ['accepted', 'mailed'])));
  if (!notices.length) return analyzeNoticeStyles([]);
  const recs = await c.o.tx.select().from(s.recommendation).where(inArray(s.recommendation.noticeId, notices.map(n => n.id)));
  const outs = await c.o.tx.select().from(s.outcome).where(eq(s.outcome.checkpoint, 90));
  const rows = notices.flatMap(n => {
    const mine = recs.filter(r => r.noticeId === n.id);
    const o = mine.map(r => outs.find(x => x.runId === r.runId && x.leaseId === r.leaseId));
    if (!mine.length || o.some(x => !x)) return []; // not at 90 days yet
    return [{ style: n.style, movedOut: o.some(x => !x!.stillTenant) }];
  });
  return analyzeNoticeStyles(rows);
}

/** Owner only: keep testing, or stop and use one style for everyone. */
export async function setNoticeStyleMode(c: Ctx, mode: 'experiment' | 'plain' | 'value'): Promise<void> {
  await requireRole(c, 'owner');
  if (mode === 'value' && !(await approvedPoints(c)).length) throw new WorkflowError('NOT_READY', 'Approve your value points first');
  await updateSettings(c, { notice_style_mode: mode });
}
