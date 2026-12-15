import { formatMoney, MIN_CONTROL, MIN_PER_STYLE, MIN_TREATED } from '@stowly/core';
import { analyze, getOrg, noticeStyleResults } from '@stowly/workflows';
import { Card, Stat } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';

export const dynamic = 'force-dynamic';

/** Proven lift: raised tenants against a randomly held-back group, after move-outs. */
export default async function Results() {
  const d = await asMember(async c => ({ org: await getOrg(c), a90: await analyze(c, 90), a180: await analyze(c, 180), styles: await noticeStyleResults(c) }));
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  return (
    <div className="space-y-6">
      <header className="border-b border-stone-300 pb-5">
        <p className="label-caps text-teal-700">Results</p>
        <h1 className="mt-1 text-3xl font-semibold tracking-tight">Results</h1>
      </header>
      {([['After 90 days', d.a90], ['After 180 days', d.a180]] as const).map(([title, a]) => (
        <Card key={title} title={title}>
          {a.status === 'not_enough_data' ? (
            <p className="text-stone-600">Not enough data yet: {a.treated} raised and {a.control} held-back tenants have reached this point. A result needs at least {MIN_TREATED} and {MIN_CONTROL}.</p>
          ) : (
            <div className="space-y-3">
              <p className={a.status === 'conclusive' ? 'font-medium' : 'text-stone-700'}>
                {a.status === 'conclusive' ? `Increases earned about ${money(a.totalLiftMonthly!)}/month more than not raising, after move-outs.` : 'No clear result yet. The difference could be in either direction.'}
              </p>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <Stat label="Extra per month" value={money(a.totalLiftMonthly ?? 0)} note={a.totalCi90 ? `90% range ${money(a.totalCi90[0])} to ${money(a.totalCi90[1])}` : undefined} />
                <Stat label="Raised tenants" value={String(a.treated)} note={`${a.actuallyRaised} actually raised`} />
                <Stat label="Held back" value={String(a.control)} />
                {a.moveOutRate && <Stat label="Move-out rate" value={`${(a.moveOutRate.treatment * 100).toFixed(1)}% vs ${(a.moveOutRate.control * 100).toFixed(1)}%`} note="raised vs held back" />}
              </div>
            </div>
          )}
        </Card>
      ))}
      <Card title="Plain or value-framed letters">
        {d.styles.status === 'not_enough_data'
          ? <p className="text-stone-600">Not enough data yet: {d.styles.plain.n} plain and {d.styles.value.n} value-framed letters have reached 90 days. A result needs at least {MIN_PER_STYLE} of each. Letters are only compared once you&apos;ve approved value points in Settings.</p>
          : (
            <div className="space-y-2">
              <p className="font-medium">{d.styles.status === 'value_better' ? `Value-framed letters had ${Math.round((d.styles.relativeFewer ?? 0) * 100)}% fewer move-outs.` : d.styles.status === 'plain_better' ? 'Plain letters had fewer move-outs.' : 'No clear difference yet.'}</p>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                <Stat label="Moved out after value-framed" value={`${(d.styles.value.rate * 100).toFixed(1)}%`} note={`${d.styles.value.n} letters`} />
                <Stat label="Moved out after plain" value={`${(d.styles.plain.rate * 100).toFixed(1)}%`} note={`${d.styles.plain.n} letters`} />
                <Stat label="Difference" value={`${d.styles.diffPts} points`} note={`90% range ${d.styles.ci90[0]} to ${d.styles.ci90[1]}`} />
              </div>
            </div>
          )}
      </Card>
      <Card title="How we measure this">
        <p className="text-sm text-stone-700">Each plan holds back a random share of tenants who would otherwise get an increase. We compare what both groups paid, counting anyone who moved out as paying nothing from then on, and we don&apos;t credit re-letting their unit. Everyone stays in the group they were assigned to, even if their increase was later skipped. The range shows how sure we are; when it includes zero we say there&apos;s no clear result.</p>
      </Card>
    </div>
  );
}
