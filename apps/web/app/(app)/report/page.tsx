import { formatMoney, MIN_CONTROL, MIN_TREATED } from '@stowly/core';
import { getOrg, weeklyReport } from '@stowly/workflows';
import { Card, Stat } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';

/** The full weekly report. The weekly message links here. Every figure comes from stored records. */
export default async function Report() {
  const { org, r } = await asMember(async c => ({ org: await getOrg(c), r: await weeklyReport(c) }));
  const money = (n: number) => formatMoney(n, org.currency, org.locale);
  const date = (d: Date) => new Intl.DateTimeFormat(org.locale, { dateStyle: 'medium' }).format(d);
  const fva = r.forecastVsActual;
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-2 border-b border-stone-300 pb-5"><div>
        <p className="label-caps text-teal-700">Results</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Weekly report</h1></div>
        <p className="text-sm text-stone-500">{r.period} · {date(r.from)} to {date(r.to)}</p>
      </div>
      <Card title="Next steps">
        <ul className="space-y-1">{r.nextSteps.map(s => <li key={s} className="flex gap-2"><span aria-hidden className="text-teal-700">→</span>{s}</li>)}</ul>
      </Card>
      <Card title="Increases">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Earning now" value={`+${money(r.earningMonthly)}/month`} note={`${money(r.earningAnnual)} a year, from tenants still here`} />
          <Stat label="Applied" value={String(r.applied.count)} note={`+${money(r.applied.monthly)}/month when applied`} />
          <Stat label="Scheduled" value={String(r.scheduled.count)} note={`+${money(r.scheduled.monthly)}/month, notices sent or due`} />
          <Stat label="Waiting for you" value={String(r.pending.count)} note={r.pending.expiresAt ? `+${money(r.pending.monthly)}/month, until ${date(r.pending.expiresAt)}` : undefined} />
        </div>
      </Card>
      <Card title="This week">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          <Stat label="Took effect" value={String(r.week.applied)} />
          <Stat label="Dropped" value={String(r.week.invalidated)} note="something changed before they took effect" />
          <Stat label="Failed" value={String(r.week.failed)} note="a notice or rent change didn't go through" />
          <Stat label="Undone" value={String(r.week.reverted)} />
        </div>
      </Card>
      <Card title="Proven lift">
        {r.lift.status === 'not_enough_data' ? <p className="text-stone-600">Not enough data yet: {r.lift.treated} raised and {r.lift.control} held-back tenants have reached 90 days. A result needs at least {MIN_TREATED} and {MIN_CONTROL}.</p>
          : r.lift.status === 'inconclusive' ? <p className="text-stone-600">No clear result yet: the difference could be anywhere from {money(r.lift.totalCi90![0])} to {money(r.lift.totalCi90![1])} a month.</p>
          : <p>Increases earned about <strong>{money(r.lift.totalLiftMonthly!)}/month</strong> more than not raising, after move-outs (90% range {money(r.lift.totalCi90![0])} to {money(r.lift.totalCi90![1])}).</p>}
        <a href="/results" className="mt-2 inline-block text-sm text-teal-700 underline">How we measure this</a>
      </Card>
      <Card title="Forecast against actual">
        {!fva ? <p className="text-stone-600">Nothing has been applied yet, so there&apos;s nothing to compare.</p> : (
          <>
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
              <Stat label="Forecast after move-outs" value={`+${money(fva.expected)}/month`} />
              <Stat label="Actual now" value={`+${money(fva.actual)}/month`} />
              <Stat label="Difference" value={`${fva.actual >= fva.expected ? '+' : '−'}${money(Math.abs(fva.actual - fva.expected))}/month`} />
            </div>
            <p className="mt-3 text-xs text-stone-500">For the {fva.items} increases that were applied: the forecast is each increase times the chance the tenant stays; actual is the increases from tenants still here. Early on, actual runs high because move-outs take time to happen.</p>
          </>
        )}
      </Card>
    </div>
  );
}
