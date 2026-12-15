import { desc, eq } from 'drizzle-orm';
import { formatMoney, type SkipReason } from '@stowly/core';
import { s } from '@stowly/db';
import { loadPlan } from '@stowly/conversation';
import { competitorFlags, loadSettings } from '@stowly/workflows';
import { Badge, Card, PageHeader, Stat } from '@/components/ui.tsx';
import { SKIP_LABELS } from '@/lib/labels.ts';
import { asMember } from '@/lib/session.ts';
import { InboxTable, type Row } from './inbox-table.tsx';
import { WhatIfPanel } from './what-if.tsx';

export const dynamic = 'force-dynamic';
type Search = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) ?? '';
const SIZE = { small: [0, 500], medium: [500, 800], large: [800, 100_000] } as const;

export default async function Inbox({ searchParams }: { searchParams: Search }) {
  const q = await searchParams;
  const data = await asMember(async (c, m) => {
    const plan = await loadPlan(c, ['pending_approval', 'draft']);
    const [run] = await c.o.tx.select().from(s.run).where(eq(s.run.status, 'completed')).orderBy(desc(s.run.createdAt)).limit(1);
    const st = (await loadSettings(c)).org;
    const flags = await competitorFlags(c, plan.items.map(i => i.rec));
    return { plan, run, st, role: m.role, flags };
  });
  const { plan, run, st, role, flags } = data;
  const money = (n: number) => formatMoney(n, plan.currency, plan.locale);
  // D46: shown, never acted on.
  const competitorNote = (x: { price: number; competitor: string; seenOn: string } | undefined) => x && `The new rent is above ${x.competitor}’s ${money(x.price)} for a similar size (you entered it, seen ${x.seenOn}). This doesn’t change the increase.`;
  const sites = [...new Set(plan.items.map(i => i.siteName))].sort(), types = [...new Set(plan.items.map(i => i.unitType))].sort();
  const f = { site: one(q.site), type: one(q.type), risk: one(q.risk), size: one(q.size) as keyof typeof SIZE | '', sort: one(q.sort) || 'delta' };
  const rows: Row[] = plan.items
    .filter(i => (!f.site || i.siteName === f.site) && (!f.type || i.unitType === f.type) && (!f.risk || i.rec.riskBand === f.risk) && (!f.size || (i.rec.deltaBp >= SIZE[f.size][0] && i.rec.deltaBp < SIZE[f.size][1])))
    .sort((a, b) => f.sort === 'unit' ? a.unitLabel.localeCompare(b.unitLabel, 'en', { numeric: true }) : f.sort === 'risk' ? b.rec.riskScore - a.rec.riskScore : b.rec.delta - a.rec.delta)
    .map(i => ({ id: i.rec.id, unit: i.unitNo, label: i.unitLabel, site: i.siteName, type: i.unitType, current: i.rec.currentRent, proposed: i.rec.proposedRent, delta: i.rec.delta, deltaBp: i.rec.deltaBp, risk: i.rec.riskBand, explanation: i.rec.explanation, status: i.rec.status, competitor: competitorNote(flags.get(i.rec.id)) }));
  const skips = run ? Object.entries(run.counts).filter(([k]) => k.startsWith('skip:')).map(([k, n]) => [SKIP_LABELS[k.slice(5) as SkipReason] ?? k.slice(5), n] as const).sort((a, b) => b[1] - a[1]) : [];
  const fc = run?.forecast;
  const canDecide = role === 'owner' || role === 'manager';

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="This week's plan" title="Approvals"
        meta={run && <span className="font-mono text-xs">Plan made {new Intl.DateTimeFormat(plan.locale, { dateStyle: 'medium', timeStyle: 'short' }).format(run.createdAt)} · expires {new Intl.DateTimeFormat(plan.locale, { dateStyle: 'medium' }).format(run.expiresAt)}</span>} />
      {!run || !fc ? <Card><p className="text-stone-600">There&apos;s no plan yet. Once your rent roll is uploaded, a plan is made every week.</p></Card> : (
        <>
          <Card>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 sm:grid-cols-5 sm:divide-x sm:divide-stone-200 [&>*]:sm:pl-6 [&>*:first-child]:sm:pl-0">
              <Stat label="Increases" value={String(plan.items.length)} note={run.mode === 'shadow' ? 'shadow mode' : undefined} />
              <Stat label="Extra per month" value={`+${money(fc.extraMonthly.expected)}`} note="after expected move-outs" />
              <Stat label="Likely range" value={`${money(fc.extraMonthly.p10)}–${money(fc.extraMonthly.p90)}`} note={fc.calibrated ? 'from your results' : 'default assumptions'} />
              <Stat label="Expected move-outs" value={`~${fc.moveOuts.expected.toFixed(1)}`} />
              <Stat label="Held back to measure" value={String(run.counts.controls ?? 0)} note={`${st.holdout_pct}% holdout`} />
            </div>
            {skips.length > 0 && (
              <details className="mt-4 text-sm">
                <summary className="cursor-pointer border-t border-stone-200 pt-4 text-stone-600 hover:text-stone-900">{skips.reduce((a, [, n]) => a + n, 0)} tenants left out, by reason</summary>
                <ul className="mt-2 grid gap-1 sm:grid-cols-2">{skips.map(([l, n]) => <li key={l} className="flex justify-between gap-4 border-b border-dashed border-stone-200 py-1"><span>{l}</span><span className="tabular-nums">{n}</span></li>)}</ul>
              </details>
            )}
          </Card>

          <form className="flex flex-wrap items-end gap-3 rounded-lg border border-stone-200 bg-white p-3 text-sm" role="search">
            <Select name="site" label="Site" value={f.site} options={sites} />
            <Select name="type" label="Unit type" value={f.type} options={types} />
            <Select name="risk" label="Move-out risk" value={f.risk} options={['low', 'medium', 'high']} />
            <Select name="size" label="Increase size" value={f.size} options={['small', 'medium', 'large']} labels={{ small: 'Under 5%', medium: '5–8%', large: '8% or more' }} />
            <Select name="sort" label="Sort by" value={f.sort} options={['delta', 'unit', 'risk']} labels={{ delta: 'Biggest increase', unit: 'Unit number', risk: 'Highest risk' }} all={false} />
            <button className="h-9 rounded-md border border-stone-900 bg-stone-900 px-3 font-semibold text-white hover:bg-stone-800">Apply filters</button>
            {(f.site || f.type || f.risk || f.size) && <a href="/inbox" className="py-1.5 text-teal-700 underline">Clear</a>}
          </form>

          <InboxTable rows={rows} total={plan.items.length} currency={plan.currency} locale={plan.locale} canDecide={canDecide && run.mode !== 'shadow'} shadow={run.mode === 'shadow'} />
          {rows.length > 0 && <p className="text-xs text-stone-500"><Badge>low</Badge> <Badge tone="amber">medium</Badge> <Badge tone="red">high</Badge> are estimated move-out risk from payment history, tenure and the size of the increase.</p>}
        </>
      )}
      <WhatIfPanel current={{ max: st.max_increase_pct, gap: st.gap_capture_pct, floor: st.occupancy_floor_pct, bands: st.risk_bands_allowed }} isOwner={role === 'owner'} />
    </div>
  );
}

function Select({ name, label, value, options, labels = {}, all = true }: { name: string; label: string; value: string; options: string[]; labels?: Record<string, string>; all?: boolean }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="label-caps text-stone-500">{label}</span>
      <select name={name} defaultValue={value} className="h-9 rounded-md border border-stone-300 bg-white px-2 hover:border-stone-500">
        {all && <option value="">All</option>}
        {options.map(o => <option key={o} value={o}>{labels[o] ?? o}</option>)}
      </select>
    </label>
  );
}
