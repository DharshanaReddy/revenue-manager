import { desc, eq, inArray, notInArray } from 'drizzle-orm';
import { formatMoney } from '@stowly/core';
import { s, type RecStatus } from '@stowly/db';
import { getOrg } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { STATUS_LABELS, statusTone } from '@/lib/labels.ts';
import { asMember } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';

export default async function History() {
  const d = await asMember(async c => {
    const org = await getOrg(c);
    const runs = await c.o.tx.select().from(s.run).orderBy(desc(s.run.createdAt)).limit(20);
    const recs = await c.o.tx.select({ r: s.recommendation, u: s.unit, site: s.site }).from(s.recommendation)
      .innerJoin(s.unit, eq(s.unit.id, s.recommendation.unitId)).innerJoin(s.site, eq(s.site.id, s.recommendation.siteId))
      .where(notInArray(s.recommendation.status, ['pending_approval', 'draft'] satisfies RecStatus[])).orderBy(desc(s.recommendation.decidedAt)).limit(300);
    const people = new Map((await c.o.tx.select().from(s.membership)).map(m => [m.userId, m.role]));
    const byRun = runs.length ? await c.o.tx.select({ runId: s.recommendation.runId, status: s.recommendation.status }).from(s.recommendation).where(inArray(s.recommendation.runId, runs.map(r => r.id))) : [];
    return { org, runs, recs, people, byRun };
  });
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  const date = (x: Date | null) => (x ? new Intl.DateTimeFormat(d.org.locale, { dateStyle: 'medium' }).format(x) : '—');
  const who = (id: string | null) => (!id ? '—' : id === 'system' ? 'Automatic' : d.people.get(id) ? `${d.people.get(id)![0]!.toUpperCase()}${d.people.get(id)!.slice(1)}` : 'Former member');
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Results</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">History</h1>
      </header>
      <Card title="Plans">
        {d.runs.length === 0 ? <p className="text-stone-600">No plans yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
            <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Made</th><th>Mode</th><th className="text-right">Increases</th><th className="text-right">Expected extra/month</th><th className="text-right">Approved</th><th>Status</th></tr></thead>
            <tbody>{d.runs.map(r => {
              const st = d.byRun.filter(x => x.runId === r.id);
              const ok = st.filter(x => !['pending_approval', 'draft', 'rejected', 'expired', 'invalidated'].includes(x.status)).length;
              return (
                <tr key={r.id} className="border-t border-stone-100">
                  <td className="py-1.5">{date(r.createdAt)}</td><td>{r.mode === 'shadow' ? 'Shadow' : r.mode === 'auto_within_guardrails' ? 'Automatic within limits' : 'Approve each plan'}</td>
                  <td className="text-right tabular-nums">{r.forecast.count}</td><td className="text-right tabular-nums">+{money(r.forecast.extraMonthly.expected)}</td>
                  <td className="text-right tabular-nums">{ok}</td><td>{r.status === 'completed' ? <Badge tone="teal">Current</Badge> : <Badge>Replaced</Badge>}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
        )}
      </Card>
      <Card title="Decisions and outcomes">
        {d.recs.length === 0 ? <p className="text-stone-600">Nothing decided yet.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2 [&_th]:whitespace-nowrap">
            <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Unit</th><th>Site</th><th className="text-right">Change</th><th>Status</th><th>Decided</th><th>By</th><th>Effective</th></tr></thead>
            <tbody>{d.recs.map(({ r, u, site }) => (
              <tr key={r.id} className="border-t border-stone-100">
                <td className="py-1.5 font-medium">{u.externalId}</td><td className="text-stone-600">{site.name}</td>
                <td className="text-right tabular-nums">{money(r.currentRent)} → {money(r.proposedRent)}</td>
                <td><Badge tone={statusTone(r.status)}>{STATUS_LABELS[r.status]}</Badge></td>
                <td>{date(r.decidedAt)}</td><td className="text-stone-600">{who(r.decidedBy)}</td><td>{r.effectiveDate ?? '—'}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
