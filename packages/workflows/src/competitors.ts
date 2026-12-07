import { desc, eq } from 'drizzle-orm';
import { competitorFlag, isFreshCompetitorPrice, isIsoDate, localDate } from '@stowly/core';
import { s } from '@stowly/db';
import type { CompetitorRow } from '@stowly/connectors';
import { actorId, log, requireRole, WorkflowError, type Ctx } from './base.ts';

/**
 * Competitor prices (D45-D46). Only what the owner or their team typed in or uploaded, each with its source
 * and the date it was seen. Nothing is fetched. Rows are this organization's alone (row-level security).
 */
export interface CompetitorInput { unitTypeId: string; competitor: string; description?: string; price: number; seenOn: string; source: string }

function check(x: CompetitorInput, today: string): void {
  if (!x.competitor.trim() || x.competitor.length > 120) throw new WorkflowError('INVALID', 'Enter the competitor’s name');
  if (!x.source.trim() || x.source.length > 500) throw new WorkflowError('INVALID', 'Say where the price came from, such as their web address or “phone call”');
  if ((x.description ?? '').length > 200) throw new WorkflowError('INVALID', 'The description is too long');
  if (!Number.isSafeInteger(x.price) || x.price <= 0) throw new WorkflowError('INVALID', 'Enter a price above zero');
  if (!isIsoDate(x.seenOn)) throw new WorkflowError('INVALID', 'Enter the date you saw the price');
  if (x.seenOn > today) throw new WorkflowError('INVALID', 'The date seen can’t be in the future');
}

async function todayFor(c: Ctx, unitTypeId: string): Promise<string> {
  const [r] = await c.o.tx.select({ tz: s.site.timeZone }).from(s.unitType).innerJoin(s.site, eq(s.site.id, s.unitType.siteId)).where(eq(s.unitType.id, unitTypeId));
  if (!r) throw new WorkflowError('NOT_FOUND', 'Choose one of your sizes');
  return localDate(c.now, r.tz);
}

export async function addCompetitorPrice(c: Ctx, x: CompetitorInput): Promise<string> {
  await requireRole(c, 'manager');
  check(x, await todayFor(c, x.unitTypeId));
  const [row] = await c.o.tx.insert(s.competitorPrice).values({
    orgId: c.o.orgId, unitTypeId: x.unitTypeId, competitor: x.competitor.trim(), description: (x.description ?? '').trim(), price: x.price,
    seenOn: x.seenOn, source: x.source.trim(), enteredBy: actorId(c.actor), via: 'form', createdAt: c.now,
  }).returning({ id: s.competitorPrice.id });
  await log(c, 'competitor.added', 'competitor_price', row!.id, undefined, { unitTypeId: x.unitTypeId, price: x.price, seenOn: x.seenOn });
  return row!.id;
}

export async function removeCompetitorPrice(c: Ctx, id: string): Promise<void> {
  await requireRole(c, 'manager');
  const [row] = await c.o.tx.delete(s.competitorPrice).where(eq(s.competitorPrice.id, id)).returning();
  if (!row) throw new WorkflowError('NOT_FOUND', 'Price not found');
  await log(c, 'competitor.removed', 'competitor_price', id, { competitor: row.competitor, price: row.price, seenOn: row.seenOn, source: row.source });
}

/** All or nothing: a row whose site or size doesn't match is an error, never a guess. */
export async function importCompetitorPrices(c: Ctx, rows: CompetitorRow[]): Promise<{ added: number; errors: { row: number; message: string }[] }> {
  await requireRole(c, 'manager');
  const types = await c.o.tx.select({ t: s.unitType, site: s.site }).from(s.unitType).innerJoin(s.site, eq(s.site.id, s.unitType.siteId));
  const find = (siteId: string, label: string) => types.find(x => x.site.externalId === siteId && x.t.label.toLowerCase() === label.toLowerCase());
  const errors: { row: number; message: string }[] = [], ready: (typeof s.competitorPrice.$inferInsert)[] = [];
  rows.forEach((r, i) => {
    const m = find(r.siteId, r.unitType);
    if (!m) { errors.push({ row: i + 2, message: `No size "${r.unitType}" at site "${r.siteId}"` }); return; }
    try { check({ ...r, unitTypeId: m.t.id }, localDate(c.now, m.site.timeZone)); } catch (e) { errors.push({ row: i + 2, message: e instanceof Error ? e.message : 'Invalid row' }); return; }
    ready.push({ orgId: c.o.orgId, unitTypeId: m.t.id, competitor: r.competitor.trim(), description: r.description.trim(), price: r.price, seenOn: r.seenOn, source: r.source.trim(), enteredBy: actorId(c.actor), via: 'csv', createdAt: c.now });
  });
  if (errors.length) return { added: 0, errors };
  if (ready.length) await c.o.tx.insert(s.competitorPrice).values(ready);
  await log(c, 'competitor.imported', 'organization', c.o.orgId, undefined, { rows: ready.length });
  return { added: ready.length, errors: [] };
}

export async function listCompetitorPrices(c: Ctx) {
  await requireRole(c, 'viewer');
  return c.o.tx.select({ p: s.competitorPrice, t: s.unitType, site: s.site }).from(s.competitorPrice)
    .innerJoin(s.unitType, eq(s.unitType.id, s.competitorPrice.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.unitType.siteId))
    .orderBy(desc(s.competitorPrice.seenOn), desc(s.competitorPrice.createdAt));
}

/** Fresh prices (seen in the last 60 days, in the site's own time zone) per unit type id. */
export async function freshCompetitorPrices(c: Ctx, unitTypeId?: string): Promise<Map<string, { price: number; competitor: string; seenOn: string }[]>> {
  const rows = await c.o.tx.select({ p: s.competitorPrice, tz: s.site.timeZone }).from(s.competitorPrice)
    .innerJoin(s.unitType, eq(s.unitType.id, s.competitorPrice.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.unitType.siteId))
    .where(unitTypeId ? eq(s.competitorPrice.unitTypeId, unitTypeId) : undefined);
  const out = new Map<string, { price: number; competitor: string; seenOn: string }[]>();
  for (const { p, tz } of rows) {
    if (!isFreshCompetitorPrice(p.seenOn, localDate(c.now, tz))) continue;
    const list = out.get(p.unitTypeId) ?? [];
    list.push({ price: p.price, competitor: p.competitor, seenOn: p.seenOn });
    out.set(p.unitTypeId, list);
  }
  return out;
}

/**
 * D46: for each increase, the cheapest fresh competitor price for that size when the new rent is above it.
 * The increase itself is never changed; this is shown to the owner beside the approval.
 */
export async function competitorFlags(c: Ctx, recs: { id: string; unitId: string; proposedRent: number }[]): Promise<Map<string, { price: number; competitor: string; seenOn: string }>> {
  const out = new Map<string, { price: number; competitor: string; seenOn: string }>();
  if (!recs.length) return out;
  const fresh = await freshCompetitorPrices(c);
  if (!fresh.size) return out;
  const typeOf = new Map((await c.o.tx.select({ id: s.unit.id, t: s.unit.unitTypeId }).from(s.unit)).map(u => [u.id, u.t]));
  for (const r of recs) {
    const list = fresh.get(typeOf.get(r.unitId) ?? '') ?? [];
    const low = competitorFlag(r.proposedRent, list.map(x => x.price));
    if (low !== null) out.set(r.id, list.find(x => x.price === low)!);
  }
  return out;
}
