import { and, eq, inArray } from 'drizzle-orm';
import { formatMoney } from '@stowly/core';
import { s, withOrg, type RootDb } from '@stowly/db';
import { explainWithLlm, type ExplainFacts, type Llm } from '@stowly/assistant';

const REASONS: Record<string, string> = {
  CAPPED_BY_MAX_PCT: 'capped by the percentage limit', CAPPED_BY_MAX_AMOUNT: 'capped by the amount limit', CAPPED_BY_STREET_RATE: 'capped at the new-customer price',
  REDUCED_FOR_RISK: 'reduced because this tenant is more likely to leave', HIGH_OCCUPANCY: 'this size is nearly full', LOW_OCCUPANCY: 'this size has space', LONG_TENURE: 'long-standing tenant',
};
/**
 * Rewrites template explanations with the LLM after a run, outside any transaction.
 * Inputs are unit labels and formatted figures only. Failures keep the template.
 */
export async function enrichExplanations(db: RootDb, orgId: string, runId: string, llm: Llm, limit = 500, log?: (event: string, data: Record<string, unknown>) => void): Promise<{ llm: number; template: number }> {
  const items = await withOrg(db, orgId, async o => {
    const [org] = await o.tx.select().from(s.organization);
    const rows = await o.tx.select({ r: s.recommendation, u: s.unit }).from(s.recommendation).innerJoin(s.unit, eq(s.unit.id, s.recommendation.unitId))
      .where(and(eq(s.recommendation.runId, runId), eq(s.recommendation.explanationSource, 'template'), inArray(s.recommendation.status, ['draft', 'pending_approval'])));
    const occ = new Map<string, string>();
    for (const u of await o.tx.select().from(s.unit)) {
      const k = u.unitTypeId, [n, d] = (occ.get(k) ?? '0/0').split('/').map(Number);
      if (u.status !== 'out_of_service') occ.set(k, `${n! + (u.status === 'occupied' ? 1 : 0)}/${d! + 1}`);
    }
    const f = (n: number) => formatMoney(n, org!.currency, org!.locale);
    return rows.slice(0, limit).map(({ r, u }) => {
      const [n, d] = occ.get(u.unitTypeId)!.split('/').map(Number);
      const facts: ExplainFacts = { unitLabel: u.label, currentRent: f(r.currentRent), streetRate: f(r.streetRateAtCalc), increase: f(r.delta), increasePct: (r.deltaBp / 100).toFixed(1), occupancyPct: String(Math.floor((n! * 100) / d!)), reasons: r.reasonCodes.map(x => REASONS[x]).filter((x): x is string => !!x) };
      return { id: r.id, facts, template: r.explanation };
    });
  });
  const out = { llm: 0, template: 0 };
  for (const it of items) {
    const e = await explainWithLlm(llm, it.facts, it.template);
    if (e.source === 'llm') {
      await withOrg(db, orgId, o => o.tx.update(s.recommendation).set({ explanation: e.text, explanationSource: 'llm', explanationPrompt: e.promptVersion })
        .where(and(eq(s.recommendation.id, it.id), eq(s.recommendation.explanationSource, 'template'))));
      out.llm++;
      log?.('llm.ok', { where: 'explain' });
    } else { out.template++; log?.('llm.fallback', { where: 'explain', reason: 'template_kept' }); }
  }
  return out;
}
