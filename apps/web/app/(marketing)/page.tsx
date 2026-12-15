import type { Metadata } from 'next';
import Link from 'next/link';
import { PITCH, PRODUCT } from '@stowly/config';
import { formatMoney, runRentCheck, sampleRentRoll, detectColumns, type RentCheckResult } from '@stowly/core';
import { REVENUE_MANAGER } from '@stowly/employees';
import { SCRIPTS } from './demo-scripts.ts';
import { EmployeeDemo, type DemoEmployee } from './employee-demo.tsx';
import { Mark } from '@/components/mark.tsx';

const TITLE = `${PRODUCT.name}: a 6th AI employee for self-storage, built by ${PITCH.builtBy}`;
const DESCRIPTION = `A proposal for ${PITCH.company}: an AI employee for pricing. It finds tenants paying below market, plans fair increases within the owner's limits, waits for a yes, and proves what they earned.`;
export const metadata: Metadata = {
  title: { absolute: TITLE }, description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: PRODUCT.name },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
  // A proposal, not a public product: kept out of search so it is never mistaken for Landlord's own site.
  robots: { index: false, follow: false },
};

/** A real calculation on the fictional sample rent roll, with a fixed date so the page doesn't change by itself. */
function sampleResult(): RentCheckResult {
  const s = sampleRentRoll('2026-01-15');
  const r = runRentCheck({ ...s, mapping: detectColumns(s.headers).mapping, currency: 'USD', dateOrder: 'MDY', today: '2026-01-15' });
  if ('problem' in r) throw new Error(r.problem);
  return r;
}
const usd = (n: number) => formatMoney(n, 'USD', 'en-US');

/**
 * How the Revenue Manager would sit next to Landlord's five AI employees (as listed on their site).
 * "Built" is only what this demo really does; "With Landlord" is a proposal.
 */
const TEAM: { theirs: string; built: string; together: string }[] = [
  { theirs: 'Sales & Customer Support', built: 'Every increase comes with its reason in plain English, and new-customer prices are suggested for each size every week.', together: 'When a tenant calls about their increase, Support can give the real reason. Quotes to new customers use the prices the owner just approved.' },
  { theirs: 'Debt Collector', built: 'By default, tenants who are behind on rent get no increase. Another system can flag a tenant as behind by signed webhook, and they are left out for 90 days.', together: 'The Debt Collector tells the Revenue Manager who is behind, so no one gets a rent rise while being chased for rent.' },
  { theirs: 'Google Ads Manager', built: 'Unit mix shows which sizes sit empty longest and which lose the most enquiries.', together: 'Ad budget goes to the sizes that are actually empty, and stops for sizes that are full.' },
  { theirs: 'AEO & SEO Marketer', built: 'Owner-approved new-customer prices for every size, changed at most 3% a week.', together: 'Prices shown online stay current and consistent with what the facility actually charges.' },
  { theirs: 'Professional Data Analyst', built: 'Every plan holds back a random group, so what pricing really earned is measured after 90 and 180 days.', together: 'The Data Analyst can answer "what did our rent increases earn?" with a proven number, not an estimate.' },
];

const FAQ: [string, string][] = [
  [`Is this part of ${PITCH.company}?`, `No. It is an independent proposal built by ${PITCH.builtBy} to show how a pricing employee could join ${PITCH.company}'s team. It is not affiliated with or endorsed by ${PITCH.company}, and every business, tenant and number in it is made up.`],
  ['Will it change rents without asking?', 'Not unless the owner chooses that. New accounts start in shadow mode, where nothing reaches tenants. After that, every plan waits for approval. There is an optional automatic mode for low- and medium-risk increases inside the owner’s limits; it has to be switched on with a typed confirmation, high-risk tenants always wait, and everything is logged.'],
  ['Can it go over the owner’s limits?', 'No. The largest increase (as a percentage and an amount), the street rate, and the minimum time since move-in and since the last increase are hard limits. The owner’s own edits go through the same checks.'],
  ['What about notice periods?', 'The owner confirms the notice period for each site, and nothing is sent until they have. New rents start on the tenant’s billing date after the full notice period, never backdated. Rules differ by state, so the owner supplies the required wording; it gives no legal advice.'],
  ['What about tenants who might leave?', 'Each increase gets a move-out risk estimate from tenure, payment history and the size of the rise. Riskier tenants get smaller increases or none, and increases can avoid the months when move-outs usually peak.'],
  ['Does the AI decide the prices?', 'No. Every number comes from fixed pricing rules the owner controls. The AI understands messages and writes explanations, and every figure it writes is checked against the real numbers. Tenant names and contact details are never sent to the AI.'],
  ['How does it prove it works?', 'Each plan randomly holds back a share of tenants who would otherwise get an increase. After 90 and 180 days it compares what both groups paid, counting anyone who moved out as paying nothing. If the difference isn’t clear, it says so.'],
];

export default function Home() {
  const r = sampleResult();
  const employees: DemoEmployee[] = [{ id: REVENUE_MANAGER.id, name: REVENUE_MANAGER.defaultName, role: REVENUE_MANAGER.role, tagline: REVENUE_MANAGER.tagline, active: true, icon: '$' }];
  return (
    <div className="bg-stone-50 text-stone-900">
      <div className="corrugated relative overflow-hidden bg-stone-950 text-stone-300">
        <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <span className="flex items-center gap-2.5">
            <Mark />
            <span className="font-display text-[15px] font-semibold tracking-wide text-white uppercase">{PRODUCT.name}</span>
            <span className="hidden text-sm text-stone-500 sm:inline">· built by {PITCH.builtBy}</span>
          </span>
          <nav aria-label="Main" className="flex items-center gap-5 text-sm">
            <a href="#team" className="hidden hover:text-white sm:inline">With {PITCH.company}&apos;s team</a>
            <a href="#how" className="hidden hover:text-white sm:inline">How it works</a>
            <a href="#faq" className="hidden hover:text-white sm:inline">FAQ</a>
            <Link href="/sign-in" className="hover:text-white">Sign in</Link>
            <Link href="/rent-check" className="rounded-md bg-teal-600 px-3 py-1.5 font-semibold text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.2)] hover:bg-teal-500">Free rent check</Link>
          </nav>
        </header>

        <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pt-14 pb-20 lg:grid-cols-[1.15fr_1fr] lg:pt-20 lg:pb-28">
          <div>
            <p className="label-caps flex items-center gap-2 text-teal-400"><span aria-hidden className="h-px w-6 bg-teal-500" />A proposal for {PITCH.company}: a 6th AI employee</p>
            <h1 className="mt-5 text-5xl leading-[1.02] font-semibold tracking-tight text-white sm:text-6xl">Meet the Revenue Manager: the AI employee that gets your rents right.</h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-stone-400">{PITCH.company}&apos;s AI employees already cover sales, overdue rent, ads, search and data. This one covers pricing. It finds tenants paying well below what new customers pay, messages the owner a plan with what it will earn and what it risks, and only acts on a yes.</p>
            <div className="mt-9 flex flex-wrap items-center gap-3">
              <a href="#demo" className="rounded-md bg-teal-600 px-5 py-3 font-semibold text-white shadow-[inset_0_-3px_0_rgb(0_0_0/0.2)] hover:bg-teal-500">See it work</a>
              <Link href="/rent-check" className="rounded-md border border-stone-600 px-5 py-3 font-semibold text-white hover:border-stone-300">Try the free rent check</Link>
            </div>
            <p className="mt-4 text-sm text-stone-500">Everything here runs on made-up data. The rent check runs in your browser and never uploads the file.</p>
          </div>

          {/* A plan as the owner would see it, from the built-in sample rent roll. */}
          <figure className="relative">
            <div aria-hidden className="absolute -inset-3 rounded-xl border border-dashed border-stone-700" />
            <div className="relative overflow-hidden rounded-lg border border-stone-700 bg-stone-50 text-stone-900 shadow-2xl shadow-black/40">
              <div className="flex items-center justify-between border-b border-stone-200 bg-white px-4 py-3">
                <span className="label-caps text-stone-500">This week&apos;s plan</span>
                <span className="rounded-sm border border-amber-300 bg-amber-50 px-1.5 font-mono text-[11px] text-amber-900 uppercase">Waiting for you</span>
              </div>
              <div className="grid grid-cols-3 divide-x divide-stone-200 border-b border-stone-200 bg-white">
                {[['Increases', String(r.priced)], ['Extra / month', `+${usd(r.addMonthly)}`], ['Cap', `${r.maxIncreasePct}%`]].map(([l, v]) => (
                  <div key={l} className="px-4 py-3"><p className="label-caps text-stone-500">{l}</p><p className="mt-1 text-xl font-semibold tabular-nums">{v}</p></div>
                ))}
              </div>
              <table className="w-full text-sm">
                <tbody>
                  {r.top.slice(0, 4).map(t => (
                    <tr key={t.unit} className="border-b border-stone-200 last:border-0">
                      <td className="py-2.5 pl-4"><span className="unit-tag">{t.unit}</span> <span className="ml-1 font-mono text-xs text-stone-500">{t.type}</span></td>
                      <td className="py-2.5 text-right text-stone-500 tabular-nums">{usd(t.current)}</td>
                      <td className="py-2.5 text-right font-semibold tabular-nums">{usd(t.proposed)}</td>
                      <td className="py-2.5 pr-4 text-right text-emerald-700 tabular-nums">+{usd(t.delta)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <div className="flex items-center justify-between gap-3 border-t border-stone-200 bg-white px-4 py-3">
                <span className="text-xs text-stone-500">Nothing changes until the owner says yes.</span>
                <span className="rounded-md bg-teal-700 px-3 py-1.5 text-sm font-semibold text-white">Approve</span>
              </div>
            </div>
            <figcaption className="relative mt-5 text-xs text-stone-500">Calculated from the rent check&apos;s built-in example rent roll ({r.rows} units, made up).</figcaption>
          </figure>
        </section>
      </div>

      <main>
        <section id="demo" aria-labelledby="demo-h" className="border-y border-stone-200 bg-white/60 py-16">
          <div className="mx-auto max-w-6xl px-5">
            <h2 id="demo-h" className="text-3xl font-semibold tracking-tight">See it work</h2>
            <p className="mt-2 max-w-2xl text-stone-700">Like a capable member of staff, it does the legwork, says what it found, and waits for the owner&apos;s OK. An example conversation with a made-up business:</p>
            <div className="mt-8"><EmployeeDemo employees={employees} scripts={SCRIPTS} /></div>
          </div>
        </section>

        <section id="team" aria-labelledby="team-h" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="team-h" className="text-3xl font-semibold tracking-tight">Built to work alongside {PITCH.company}&apos;s five</h2>
          <p className="mt-2 max-w-3xl text-stone-700">Pricing touches every other job at a storage facility. &ldquo;Built&rdquo; is what this demo does today. &ldquo;With {PITCH.company}&rdquo; is how it could hand work to each existing AI employee.</p>
          <ul className="mt-8 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
            {TEAM.map(t => (
              <li key={t.theirs} className="rounded-lg border border-stone-200 bg-white p-5">
                <h3 className="font-semibold">{t.theirs}</h3>
                <p className="mt-3 text-xs font-medium tracking-wide text-teal-800 uppercase">Built</p>
                <p className="mt-1 text-sm text-stone-700">{t.built}</p>
                <p className="mt-3 text-xs font-medium tracking-wide text-stone-500 uppercase">With {PITCH.company} (proposed)</p>
                <p className="mt-1 text-sm text-stone-700">{t.together}</p>
              </li>
            ))}
          </ul>
        </section>

        <section id="how" aria-labelledby="how-h" className="mx-auto max-w-6xl px-5 pb-16">
          <h2 id="how-h" className="text-3xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[['Finds', 'Every week it compares each tenant’s rent with what new customers pay for the same size, within the owner’s limits.'],
              ['Messages the owner', 'A short plan in chat (WhatsApp and email once a provider is connected): how many increases, what they should earn after likely move-outs, and the risk.'],
              ['Waits for a yes', '“Approve all”, “skip 214”, “cap at 7%”. Every change needs a yes from the owner.'],
              ['Proves it', 'A random group is held back, so after 90 days the owner sees what the increases really earned, not a guess.']].map(([h, p], i) => (
              <li key={h} className="rounded-lg border border-stone-200 bg-white p-5"><span className="font-mono text-xs font-semibold text-teal-700">0{i + 1}</span><h3 className="mt-1 text-lg font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="whatif" className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-12 lg:grid-cols-2">
          <div>
            <h2 id="whatif" className="text-2xl font-semibold tracking-tight">Try a limit before setting it</h2>
            <p className="mt-2 text-stone-700">Ask “what if I cap at 7%?” in chat, or use the what-if panel. It prices every tenant again with the new limit and shows the difference in money and expected move-outs. Nothing changes unless the owner chooses to use it.</p>
          </div>
          <figure className="rounded-lg border border-stone-200 bg-white p-5 shadow-sm">
            <figcaption className="text-xs text-stone-500">Example with made-up data</figcaption>
            <p className="mt-2 text-sm text-stone-600">With a 7% limit, 50% of the gap, an 80% occupancy floor:</p>
            <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[['Increases', '31', 'now 38'], ['Extra per month', '+$930', 'now +$1,140'], ['Likely range', '$840–$1,010', ''], ['Expected move-outs', '~1.6', 'now ~2']].map(([l, v, n]) => (
                <div key={l}><dt className="text-xs text-stone-500">{l}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd>{n && <dd className="text-xs text-stone-500">{n}</dd>}</div>))}
            </dl>
          </figure>
        </section>

        <section aria-labelledby="lift" className="corrugated bg-stone-950 py-16 text-stone-300">
          <div className="mx-auto max-w-6xl px-5">
            <h2 id="lift" className="text-2xl font-semibold tracking-tight text-white">Proven lift, not a promise</h2>
            <p className="mt-2 max-w-3xl">Most pricing tools say what they expect to earn. The Revenue Manager also holds back a random share of tenants and compares what both groups actually paid after 90 and 180 days, counting move-outs. If the difference isn&apos;t clear yet, it says “no clear result”, not a made-up number.</p>
            <p className="mt-4 font-mono text-xs text-teal-400">This is a demo, so there are no customer results yet. The measurement itself is built and tested.</p>
          </div>
        </section>

        <section aria-labelledby="control" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="control" className="text-2xl font-semibold tracking-tight">The owner stays in control</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[['Shadow mode first', 'Start by watching what it would do. Nothing reaches tenants until the owner switches modes.'],
              ['Approval', 'Plans wait for a yes, by chat or in the dashboard. Approvals expire if nobody answers.'],
              ['Hard limits', 'Largest increase, street rate, time since move-in and last increase. Nothing goes over them, the owner’s own edits included.'],
              ['Undo', '“Undo 214” cancels before a notice, sends a correction after one, or restores the old rent. Everything is logged.']].map(([h, p]) => (
              <li key={h} className="rounded-lg border border-stone-200 bg-white p-5"><h3 className="font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></li>))}
          </ul>
        </section>

        <section aria-labelledby="data" className="mx-auto max-w-6xl px-5 pb-16">
          <div className="rounded-lg border border-stone-200 bg-white p-6">
            <h2 id="data" className="text-2xl font-semibold tracking-tight">Each operator&apos;s data stays theirs</h2>
            <p className="mt-2 max-w-3xl text-stone-700">An operator&apos;s rents, occupancy and results set their prices and nobody else&apos;s. Data is never pooled across operators, and each business is sealed off at the database level. Tenant names and contact details never go to the AI, and an operator can export or erase a tenant&apos;s data on request.</p>
          </div>
        </section>

        <section aria-labelledby="check" className="border-y border-stone-200 bg-white py-16">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 lg:grid-cols-2">
            <div>
              <h2 id="check" className="text-2xl font-semibold tracking-tight">A free rent check that brings in leads</h2>
              <p className="mt-2 text-stone-700">An operator uploads a rent roll (CSV or Excel) and sees what they could add, the full gap to their street rates, and which units matter most. It uses the same pricing engine and runs entirely in the browser.</p>
              <Link href="/rent-check" className="mt-5 inline-block rounded-xl bg-teal-700 px-5 py-3 font-medium text-white hover:bg-teal-800">Try the free rent check</Link>
            </div>
            <figure className="rounded-lg border border-stone-200 bg-stone-50 p-5">
              <figcaption className="text-xs text-stone-500">Sample result, calculated from the check&apos;s built-in example rent roll ({r.rows} units, made up)</figcaption>
              <p className="mt-2 text-lg">About <strong>{usd(r.addMonthly)}/month</strong> ({usd(r.addYearly)}/year) within a {r.maxIncreasePct}% cap.</p>
              <p className="text-sm text-stone-600">{r.belowMarket} of {r.occupied} tenants pay less than the street rate; total gap {usd(r.gapMonthly)}/month.</p>
              <ul className="mt-3 space-y-1 text-sm">{r.byType.slice(0, 4).map(t => <li key={t.type} className="flex justify-between"><span>{t.type}</span><span className="tabular-nums">+{usd(t.addMonthly)} of {usd(t.gapMonthly)}</span></li>)}</ul>
            </figure>
          </div>
        </section>

        <section aria-labelledby="more" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="more" className="sr-only">More of what it does</h2>
          <div className="grid gap-4 md:grid-cols-3">
            {[['Talks like a colleague', 'Owners chat in plain language: “why unit 214?”, “skip 214”, “pause”. Anything that changes something asks for a yes first.'],
              ['Seasonal timing', 'It learns which months move-outs peak at each site and starts increases after them, or waits for a better month, and says why.'],
              ['Notices that keep tenants', 'Letters always show the rents, the date and how to get in touch. Optionally they add true facts the owner approves, and it tests plain against value-framed letters to see which keeps more tenants.']].map(([h, p]) => (
              <div key={h} className="rounded-lg border border-stone-200 bg-white p-5"><h3 className="font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></div>))}
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-h" className="mx-auto max-w-3xl px-5 pb-20">
          <h2 id="faq-h" className="text-2xl font-semibold tracking-tight">Questions</h2>
          <div className="mt-6 divide-y divide-stone-200 rounded-lg border border-stone-200 bg-white">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group p-5">
                <summary className="cursor-pointer list-none font-medium marker:hidden">{q}<span aria-hidden className="float-right text-stone-400 group-open:rotate-45">+</span></summary>
                <p className="mt-2 text-stone-700">{a}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="border-t border-stone-200 py-8 text-sm text-stone-500">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-4 px-5">
          <span>{PRODUCT.name} · built by {PITCH.builtBy} as a proposal for {PITCH.company}</span>
          <span>Not affiliated with or endorsed by {PITCH.company}. All data shown is made up.</span>
        </div>
      </footer>
    </div>
  );
}
