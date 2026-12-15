import type { Metadata } from 'next';
import { formatMoney, isFreshCompetitorPrice, localDate, STREET_CONFIG } from '@stowly/core';
import { s } from '@stowly/db';
import { TEMPLATES } from '@stowly/connectors';
import { eq } from 'drizzle-orm';
import { getOrg, listCompetitorPrices } from '@stowly/workflows';
import { Badge, Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { AddPrice, Remove, Upload } from './forms.tsx';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Competitor prices' };

/** D45-D46: prices the owner entered, each with where and when it was seen. Nothing is fetched. */
export default async function Competitors() {
  const d = await asMember(async (c, m) => {
    const sizes = await c.o.tx.select({ t: s.unitType, site: s.site }).from(s.unitType).innerJoin(s.site, eq(s.site.id, s.unitType.siteId));
    return { org: await getOrg(c), role: m.role, sizes, rows: await listCompetitorPrices(c), now: c.now, today: localDate(c.now, sizes[0]?.site.timeZone ?? 'UTC') };
  });
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  const canEdit = d.role !== 'viewer';
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Pricing</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Competitor prices</h1>
        <p className="mt-1 max-w-3xl text-stone-600">
          Prices you or your team found, each matched to one of your sizes. They nudge new-customer price suggestions by a step when yours is more than {STREET_CONFIG.competitorGapPct}% away, inside your usual limits.
          A rent increase above the cheapest one is flagged on the approvals page but never changed. Prices older than {STREET_CONFIG.competitorMaxAgeDays} days are ignored. Nothing is collected automatically, and your prices are never used for anyone else.
        </p>
      </header>
      {canEdit && (
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <Card title="Add a price">{d.sizes.length ? <AddPrice sizes={d.sizes.map(x => ({ id: x.t.id, label: `${x.t.label} at ${x.site.name}` }))} today={d.today} /> : <p className="text-stone-600">Import your units first.</p>}</Card>
          <Card title="Upload a spreadsheet">
            <p className="mb-3 text-sm text-stone-600">Columns: <code className="text-xs">{TEMPLATES.competitors.join(', ')}</code>. Dates as YYYY-MM-DD. If any row has a problem, nothing is saved.</p>
            <Upload />
          </Card>
        </div>
      )}
      <Card title={d.rows.length ? `${d.rows.length} price${d.rows.length === 1 ? '' : 's'}` : 'No prices yet'}>
        {d.rows.length === 0 ? <p className="text-stone-600">Add a price above to compare your sizes with nearby stores.</p> : (
          <div className="overflow-x-auto"><table className="w-full text-sm [&_td]:px-2 [&_th]:px-2">
            <thead className="text-left text-xs text-stone-500"><tr><th className="py-1.5">Your size</th><th>Competitor</th><th className="text-right">Price</th><th>Seen</th><th>Source</th><th /></tr></thead>
            <tbody>{d.rows.map(({ p, t, site }) => (
              <tr key={p.id} className="border-t border-stone-100 align-top">
                <td className="py-1.5">{t.label}, {site.name}{t.streetRate ? <span className="block text-xs text-stone-500">yours: {money(t.streetRate)}</span> : null}</td>
                <td>{p.competitor}{p.description && <span className="block text-xs text-stone-500">{p.description}</span>}</td>
                <td className="text-right tabular-nums">{money(p.price)}</td>
                <td className="whitespace-nowrap">{p.seenOn} {!isFreshCompetitorPrice(p.seenOn, localDate(d.now, site.timeZone)) && <Badge>not counted: over {STREET_CONFIG.competitorMaxAgeDays} days old</Badge>}</td>
                <td className="max-w-xs break-words text-stone-600">{p.source}</td>
                <td className="text-right">{canEdit && <Remove id={p.id} />}</td>
              </tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </div>
  );
}
