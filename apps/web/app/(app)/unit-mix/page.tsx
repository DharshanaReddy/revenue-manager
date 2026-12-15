import { formatMoney } from '@stowly/core';
import { getOrg, unitMix } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { Payback } from './payback.tsx';

export const dynamic = 'force-dynamic';

/** Unit-mix advice (D43): measures per size, sizes that stay full or empty, and conversion ideas. Suggestions only. */
export default async function UnitMix() {
  const d = await asMember(async c => ({ org: await getOrg(c), mix: await unitMix(c) }));
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Pricing</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Unit mix</h1>
        <p className="mt-1 text-stone-600">How each size is doing, and ideas for changing the mix. These are suggestions only: nothing is ever changed for you.</p>
      </header>
      {d.mix.map(site => (
        <Card key={site.siteId} title={site.site}>
          <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
            <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Size</th><th className="text-right">Units</th><th className="text-right">Full</th><th className="text-right">6-month trend</th><th className="text-right">Days empty</th><th className="text-right">Rent per sq ft</th><th className="text-right">Missed enquiries</th><th /></tr></thead>
            <tbody>{site.metrics.map(m => (
              <tr key={m.unitTypeId} className="border-t border-stone-100">
                <td className="py-1.5 font-medium">{m.label}</td><td className="text-right tabular-nums">{m.units}</td>
                <td className="text-right tabular-nums">{Math.floor(m.occupancyBp / 100)}%</td>
                <td className="text-right tabular-nums">{m.trendPts === null ? '—' : `${m.trendPts > 0 ? '+' : ''}${m.trendPts} pts`}</td>
                <td className="text-right tabular-nums">{m.avgDaysVacant ?? '—'}</td>
                <td className="text-right tabular-nums">{m.revenuePerArea === null ? '—' : money(m.revenuePerArea)}</td>
                <td className="text-right tabular-nums">{m.unmetEnquiries ?? '—'}</td>
                <td>{m.flag === 'persistently_full' ? <Badge tone="teal">Full for 3 months</Badge> : m.flag === 'persistently_empty' ? <Badge tone="amber">Empty for 3 months</Badge> : null}</td>
              </tr>
            ))}</tbody>
          </table></div>
          {site.suggestions.length === 0
            ? <p className="mt-3 text-sm text-stone-600">No conversion idea here: that needs one size full for three months and a larger size, which divides evenly into it, empty for three months.</p>
            : site.suggestions.map(sg => (
              <div key={sg.from + sg.to} className="mt-4 rounded-xl border border-stone-200 p-4">
                <p className="font-medium">Convert {sg.convert} empty {sg.fromLabel} into {sg.into} {sg.toLabel}</p>
                <p className="mt-1 text-sm text-stone-700">Rent now from those units: about {money(sg.monthlyBefore)} a month. After: about {money(sg.monthlyAfter)}. Difference: <strong>{money(sg.monthlyDifference)} a month</strong>, before conversion costs.</p>
                <ul className="mt-2 list-disc pl-5 text-xs text-stone-500">{sg.assumptions.map(a => <li key={a}>{a}</li>)}</ul>
                <Payback monthlyDifference={sg.monthlyDifference} currency={d.org.currency} locale={d.org.locale} />
              </div>
            ))}
        </Card>
      ))}
      <p className="text-xs text-stone-500">“6-month trend”, “days empty” and “full for 3 months” need history from your uploads, so they fill in over time. Missed enquiries need enquiry data sent from another system.</p>
    </div>
  );
}
