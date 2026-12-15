import { desc, eq } from 'drizzle-orm';
import { exponentOf, formatMoney } from '@stowly/core';
import { s } from '@stowly/db';
import { getOrg, loadSettings, streetComparison, streetSignals } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { Decide, Enable, Limits } from './forms.tsx';

export const dynamic = 'force-dynamic';
const STATUS: Record<string, string> = { pending_approval: 'Waiting for you', draft: 'Shadow only', approved: 'Approved', applied: 'Applied', rejected: 'Skipped', expired: 'Expired', superseded: 'Replaced', awaiting_manual_apply: 'Change it by hand', apply_failed: 'Failed' };

/** New-customer prices (D39-D41): suggestions per unit type, the owner's limits, and how earlier changes compare. */
export default async function StreetRates() {
  const d = await asMember(async (c, m) => ({
    org: await getOrg(c), st: (await loadSettings(c)).org, role: m.role,
    recs: await c.o.tx.select({ r: s.streetRecommendation, t: s.unitType, site: s.site }).from(s.streetRecommendation)
      .innerJoin(s.unitType, eq(s.unitType.id, s.streetRecommendation.unitTypeId)).innerJoin(s.site, eq(s.site.id, s.streetRecommendation.siteId))
      .orderBy(desc(s.streetRecommendation.createdAt)).limit(100),
    signals: await streetSignals(c), comparison: await streetComparison(c),
  }));
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  const exp = exponentOf(d.org.currency), plain = (n: number) => (n / 10 ** exp).toFixed(exp);
  const waiting = d.recs.filter(x => x.r.status === 'pending_approval');
  const canDecide = d.role !== 'viewer', isOwner = d.role === 'owner';
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Pricing</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">New-customer prices</h1>
        <p className="mt-1 text-stone-600">Suggested street rates per size, within your limits and at most {d.st.street_max_week_pct}% a week. Every change waits for your approval. Tenants already renting are not affected.</p>
      </header>
      {!d.st.street_pricing_enabled ? (
        <Card><p className="mb-3 text-stone-700">Suggestions are off. Switching on sets limits of ±15% around each size&apos;s current price, which you can change below.</p>{isOwner ? <Enable /> : <p className="text-sm text-stone-500">Only an owner can switch this on.</p>}</Card>
      ) : (
        <Card title={waiting.length ? `${waiting.length} waiting for you` : 'Nothing waiting'} actions={canDecide && waiting.length > 1 ? <div className="flex gap-2"><Decide ids={waiting.map(x => x.r.id)} approve label={`Approve all ${waiting.length}`} /><Decide ids={waiting.map(x => x.r.id)} approve={false} label="Skip all" /></div> : undefined}>
          {d.recs.length === 0 ? <p className="text-stone-600">No suggestions this week: every size is holding steady.</p> : (
            <ul className="divide-y divide-stone-100">{d.recs.slice(0, 30).map(({ r }) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="min-w-0 max-w-2xl"><p className="text-sm">{r.explanation}</p><p className="text-xs text-stone-500">{r.period}</p></div>
                <div className="flex items-center gap-2">
                  <Badge tone={r.status === 'pending_approval' ? 'teal' : r.status === 'applied' ? 'green' : r.status === 'apply_failed' ? 'red' : 'stone'}>{STATUS[r.status] ?? r.status}</Badge>
                  {canDecide && r.status === 'pending_approval' && <><Decide ids={[r.id]} approve label="Approve" /><Decide ids={[r.id]} approve={false} label="Skip" /></>}
                </div>
              </li>
            ))}</ul>
          )}
        </Card>
      )}
      <Card title="Sizes and limits">
        <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
          <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Size</th><th>Site</th><th className="text-right">Price now</th><th className="text-right">Full</th><th className="text-right">4 weeks ago</th><th className="text-right">Days empty</th><th>Limits</th></tr></thead>
          <tbody>{d.signals.map(x => (
            <tr key={x.unitType.id} className="border-t border-stone-100">
              <td className="py-1.5 font-medium">{x.unitType.label}</td><td className="text-stone-600">{x.site.name}</td>
              <td className="text-right tabular-nums">{x.unitType.streetRate ? money(x.unitType.streetRate) : '—'}</td>
              <td className="text-right tabular-nums">{x.rentable ? `${Math.floor((x.occupied * 100) / x.rentable)}%` : '—'}</td>
              <td className="text-right tabular-nums">{x.before?.rentable ? `${Math.floor((x.before.occupied * 100) / x.before.rentable)}%` : '—'}</td>
              <td className="text-right tabular-nums">{x.avgDaysVacant ?? '—'}</td>
              <td>{x.limits ? (isOwner ? <Limits unitTypeId={x.unitType.id} min={plain(x.limits.min)} max={plain(x.limits.max)} /> : `${money(x.limits.min)}–${money(x.limits.max)}`) : <span className="text-stone-500">not set</span>}</td>
            </tr>
          ))}</tbody>
        </table></div>
        <p className="mt-2 text-xs text-stone-500">“4 weeks ago” and “days empty” fill in as your uploads build up history.</p>
      </Card>
      <Card title="How earlier changes compare">
        {d.comparison.length === 0 ? <p className="text-stone-600">Nothing to compare yet: a change needs 28 days of data afterwards.</p> : (
          <>
            <table className="w-full text-sm [&_td]:px-2 [&_th]:px-2"><thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Size</th><th>Changed</th><th className="text-right">Occupancy since</th><th className="text-right">Sizes that didn&apos;t change</th></tr></thead>
              <tbody>{d.comparison.map(x => <tr key={x.recommendationId + x.on} className="border-t border-stone-100"><td className="py-1.5">{x.label}, {x.site}</td><td>{x.on}, {(x.changeBp / 100).toFixed(1)}%</td><td className="text-right tabular-nums">{x.thisDeltaPts > 0 ? '+' : ''}{x.thisDeltaPts} pts</td><td className="text-right tabular-nums">{x.othersDeltaPts === null ? '—' : `${x.othersDeltaPts > 0 ? '+' : ''}${x.othersDeltaPts} pts (${x.matched})`}</td></tr>)}</tbody></table>
            <p className="mt-2 text-xs text-stone-500">A before-and-after comparison with sizes that didn&apos;t change at the same time. It is not proof that the price change caused the difference.</p>
          </>
        )}
      </Card>
    </div>
  );
}
