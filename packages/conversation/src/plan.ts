import { desc, eq, inArray } from 'drizzle-orm';
import { formatMoney, parseMoney, type Currency } from '@stowly/core';
import { s, type RecStatus } from '@stowly/db';
import { getOrg, type Ctx, type Rec } from '@stowly/workflows';

export interface Item { rec: Rec; unitNo: string; unitLabel: string; unitType: string; siteName: string }
export interface Plan { runId: string | null; mode: string | null; items: Item[]; money: (n: number) => string; currency: Currency; locale: string }

/** Loads the latest plan plus labels for resolving references. Read-only. */
export async function loadPlan(c: Ctx, statuses: RecStatus[] = ['pending_approval', 'draft']): Promise<Plan> {
  const org = await getOrg(c);
  const money = (n: number) => formatMoney(n, org.currency, org.locale);
  const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.status, 'completed')).orderBy(desc(s.run.createdAt)).limit(1);
  const rows = await c.o.tx.select({ rec: s.recommendation, unit: s.unit, type: s.unitType, site: s.site }).from(s.recommendation)
    .innerJoin(s.unit, eq(s.unit.id, s.recommendation.unitId)).innerJoin(s.unitType, eq(s.unitType.id, s.unit.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.recommendation.siteId))
    .where(inArray(s.recommendation.status, statuses));
  const items = rows.filter(r => statuses.some(x => x !== 'pending_approval' && x !== 'draft') || r.rec.runId === run?.id)
    .map(r => ({ rec: r.rec, unitNo: r.unit.externalId, unitLabel: r.unit.label, unitType: r.type.label, siteName: r.site.name }))
    .sort((a, b) => a.unitLabel.localeCompare(b.unitLabel, 'en', { numeric: true }));
  return { runId: run?.id ?? null, mode: run?.mode ?? null, items, money, currency: org.currency, locale: org.locale };
}

export type Resolved = { ok: true; items: Item[] } | { ok: false; question: string };
const size = (x: string) => x.toLowerCase().replace(/\s/g, '').replace('×', 'x').replace(/s$/, '');

/** Matches references in code. Anything that matches nothing or more than one thing becomes a question, never a guess. */
export function resolve(plan: Plan, refs: string[]): Resolved {
  const out = new Map<string, Item>();
  for (const raw of refs) {
    const ref = raw.trim().toLowerCase().replace(/^(?:unit|units|#)\s*/, '');
    const siteMatch = /(?:\bat|\bin)\s+(.+)$/.exec(ref);
    const site = siteMatch ? siteMatch[1]!.replace(/^the\s+/, '') : null;
    const core = (siteMatch ? ref.slice(0, siteMatch.index) : ref).replace(/^the\s+/, '').trim();
    let pool = plan.items;
    if (site) {
      pool = pool.filter(i => i.siteName.toLowerCase() === site || i.siteName.toLowerCase().includes(site));
      if (!pool.length) return { ok: false, question: `I can't find a site called "${raw}" in this plan. Which site do you mean?` };
    }
    let hits: Item[];
    if (/^[a-z]?\d{1,5}[a-z]?$/.test(core)) {
      hits = pool.filter(i => i.unitNo.toLowerCase() === core);
      if (hits.length > 1) return { ok: false, question: `There's a unit ${core} at ${[...new Set(hits.map(h => h.siteName))].join(' and ')}. Which site?` };
    } else if (/^\d{1,2}\s?[x×]\s?\d{1,2}s?$/.test(core)) hits = pool.filter(i => size(i.unitType) === size(core));
    else return { ok: false, question: `I'm not sure which units "${raw}" means. Can you give unit numbers or a size like 10x10?` };
    if (!hits.length) return { ok: false, question: `I can't find ${raw} in this plan. Want me to show the list?` };
    for (const h of hits) out.set(h.rec.id, h);
  }
  return { ok: true, items: [...out.values()] };
}

/** "make 214 £6": an amount below the current rent is read as an increase of that much. The confirmation shows both figures. */
export function editTarget(item: Item, amount: string, currency: Currency): { newRent: number; read: 'increase_by' | 'new_rent' } | null {
  const v = parseMoney(amount.replace(/^[£$€]/, ''), currency);
  if (v === null || v <= 0) return null;
  return v < item.rec.currentRent ? { newRent: item.rec.currentRent + v, read: 'increase_by' } : { newRent: v, read: 'new_rent' };
}
export const sumDelta = (items: Item[]) => items.reduce((a, i) => a + i.rec.delta, 0);
export const plural = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
export { formatMoney };
