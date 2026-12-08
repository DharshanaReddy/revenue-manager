import type { Metadata } from 'next';
import Link from 'next/link';
import { PRODUCT } from '@stowly/config';
import { formatMoney, runRentCheck, sampleRentRoll, detectColumns, type RentCheckResult } from '@stowly/core';
import { EMPLOYEES } from '@stowly/employees';
import { SCRIPTS } from './demo-scripts.ts';
import { EmployeeDemo, type DemoEmployee } from './employee-demo.tsx';

const TITLE = `${PRODUCT.name}: an AI revenue manager for self-storage`;
const DESCRIPTION = 'Finds tenants paying below market, messages you a plan with what it will earn and risk, waits for your OK, and proves the result with a held-back group. Check your rents free.';
export const metadata: Metadata = {
  title: { absolute: TITLE }, description: DESCRIPTION,
  openGraph: { title: TITLE, description: DESCRIPTION, type: 'website', siteName: PRODUCT.name },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
  robots: { index: true, follow: true },
};

/** A real calculation on the fictional sample rent roll, with a fixed date so the page doesn't change by itself. */
function sampleResult(): RentCheckResult {
  const s = sampleRentRoll('2026-01-15');
  const r = runRentCheck({ ...s, mapping: detectColumns(s.headers).mapping, currency: 'USD', dateOrder: 'MDY', today: '2026-01-15' });
  if ('problem' in r) throw new Error(r.problem);
  return r;
}
const ICON: Record<string, string> = { revenue_manager: '$', collections: '⌛', sales: '✉' };
const usd = (n: number) => formatMoney(n, 'USD', 'en-US');

const FAQ: [string, string][] = [
  ['Will it change rents without asking me?', 'Not unless you choose that. New accounts start in shadow mode, where nothing reaches tenants. After that, every plan waits for your approval. There is an optional automatic mode for low- and medium-risk increases inside your limits; you have to switch it on and type a confirmation, high-risk tenants always wait for you, and everything is logged.'],
  ['Can it go over my limits?', 'No. Your largest increase (as a percentage and an amount), your street rate, the minimum time since move-in and since the last increase are hard limits. Your own edits go through the same checks.'],
  ['What about notice periods?', 'You confirm the notice period for each site, and nothing is sent until you have. New rents start on the tenant’s billing date after the full notice period, never backdated. You are responsible for checking local legal requirements; we don’t give legal advice.'],
  ['What about tenants who might leave?', 'Each increase gets a move-out risk estimate from tenure, payment history and the size of the rise. Riskier tenants get smaller increases or none, depending on your settings, and increases can avoid the months when your move-outs usually peak.'],
  ['Is my data shared with other operators?', 'No. Your rents, occupancy and results are used only for your own prices. We never pool data across businesses or train shared pricing models on it. Tenant names and contact details are never sent to the AI.'],
  ['How do you prove it works?', 'Each plan randomly holds back a share of tenants who would otherwise get an increase. After 90 and 180 days we compare what both groups paid, counting anyone who moved out as paying nothing. If the difference isn’t clear, we say so.'],
];

export default function Home() {
  const r = sampleResult();
  const employees: DemoEmployee[] = EMPLOYEES.map(e => ({ id: e.id, name: e.defaultName, role: e.role, tagline: e.tagline, active: e.status === 'active', icon: ICON[e.id] ?? '•' }));
  return (
    <div className="bg-stone-50 text-stone-900">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-4">
        <span className="text-lg font-semibold tracking-tight">{PRODUCT.name}</span>
        <nav aria-label="Main" className="flex items-center gap-4 text-sm">
          <a href="#how" className="hidden text-stone-700 hover:text-stone-900 sm:inline">How it works</a>
          <a href="#faq" className="hidden text-stone-700 hover:text-stone-900 sm:inline">FAQ</a>
          <Link href="/sign-in" className="text-stone-700 hover:text-stone-900">Sign in</Link>
          <Link href="/rent-check" className="rounded-lg bg-teal-700 px-3 py-1.5 font-medium text-white hover:bg-teal-800">Free rent check</Link>
        </nav>
      </header>

      <main>
        <section className="mx-auto max-w-6xl px-5 pt-12 pb-16 sm:pt-20">
          <p className="text-sm font-medium text-teal-800">An AI employee for self-storage operators</p>
          <h1 className="mt-3 max-w-3xl text-4xl font-semibold tracking-tight sm:text-5xl">Your rents, priced like the big operators price theirs, with proof it&apos;s working.</h1>
          <p className="mt-5 max-w-2xl text-lg text-stone-700">{PRODUCT.name}&apos;s {PRODUCT.aiRole} finds tenants paying well below what new customers pay, messages you a plan with what it will earn and what it risks, and only acts when you reply yes.</p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href="/rent-check" className="rounded-xl bg-teal-700 px-5 py-3 font-medium text-white shadow-sm hover:bg-teal-800">Check your rents free: see what you&apos;re leaving on the table in 60 seconds</Link>
            {/* TODO: real booking link */}
            <a href="mailto:TODO-demo@example.invalid" className="rounded-xl border border-stone-300 bg-white px-5 py-3 font-medium hover:bg-stone-100">Book a demo</a>
          </div>
          <p className="mt-3 text-sm text-stone-500">The rent check runs in your browser. Your file is never uploaded.</p>
        </section>

        <section aria-labelledby="employees" className="border-y border-stone-200 bg-white/60 py-16">
          <div className="mx-auto max-w-6xl px-5">
            <h2 id="employees" className="text-3xl font-semibold tracking-tight">Meet your AI employees</h2>
            <p className="mt-2 max-w-2xl text-stone-700">They work like a capable member of staff: they do the legwork, tell you what they found, and wait for your OK. This is an example conversation with a made-up business.</p>
            <div className="mt-8"><EmployeeDemo employees={employees} scripts={SCRIPTS} /></div>
          </div>
        </section>

        <section id="how" aria-labelledby="how-h" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="how-h" className="text-3xl font-semibold tracking-tight">How it works</h2>
          <ol className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[['Finds', 'Every week it compares each tenant’s rent with what new customers pay for the same size, within your limits.'],
              ['Messages you', 'A short plan in the app (WhatsApp and email once connected): how many increases, what they should earn after likely move-outs, and the risk.'],
              ['You reply to approve', '“Approve all”, “skip 214”, “cap at 7%”. Every change needs your yes. Reply STOP any time.'],
              ['Proves it', 'A random group is held back, so after 90 days you see what the increases really earned, not a guess.']].map(([h, p], i) => (
              <li key={h} className="rounded-2xl border border-stone-200 bg-white p-5"><span className="text-sm font-medium text-teal-800">{i + 1}</span><h3 className="mt-1 text-lg font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="whatif" className="mx-auto grid max-w-6xl items-center gap-8 px-5 py-12 lg:grid-cols-2">
          <div>
            <h2 id="whatif" className="text-2xl font-semibold tracking-tight">Try a limit before you set it</h2>
            <p className="mt-2 text-stone-700">Ask “what if I cap at 7%?” in chat, or use the what-if panel. It prices every tenant again with the new limit and shows the difference in money and expected move-outs. Nothing changes unless you choose to use it.</p>
          </div>
          <figure className="rounded-2xl border border-stone-200 bg-white p-5 shadow-sm">
            <figcaption className="text-xs text-stone-500">Example with made-up data</figcaption>
            <p className="mt-2 text-sm text-stone-600">With a 7% limit, 50% of the gap, an 80% occupancy floor:</p>
            <dl className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              {[['Increases', '31', 'now 38'], ['Extra per month', '+$930', 'now +$1,140'], ['Likely range', '$840–$1,010', ''], ['Expected move-outs', '~1.6', 'now ~2']].map(([l, v, n]) => (
                <div key={l}><dt className="text-xs text-stone-500">{l}</dt><dd className="text-lg font-semibold tabular-nums">{v}</dd>{n && <dd className="text-xs text-stone-500">{n}</dd>}</div>))}
            </dl>
          </figure>
        </section>

        <section aria-labelledby="lift" className="bg-teal-900 py-16 text-teal-50">
          <div className="mx-auto max-w-6xl px-5">
            <h2 id="lift" className="text-2xl font-semibold tracking-tight text-white">Proven lift, not a promise</h2>
            <p className="mt-2 max-w-3xl">Most pricing tools tell you what they expect to earn. {PRODUCT.name} also holds back a random share of tenants and compares what both groups actually paid after 90 and 180 days, counting move-outs. If the difference isn&apos;t clear yet, it says “no clear result”, not a made-up number.</p>
            <p className="mt-4 text-sm text-teal-200">TODO: real stat once customers have 90-day results.</p>
          </div>
        </section>

        <section aria-labelledby="control" className="mx-auto max-w-6xl px-5 py-16">
          <h2 id="control" className="text-2xl font-semibold tracking-tight">You stay in control</h2>
          <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[['Shadow mode first', 'Start by watching what it would do. Nothing reaches tenants until you switch modes.'],
              ['Your approval', 'Plans wait for your yes, by chat or in the dashboard. Approvals expire if you don’t answer.'],
              ['Hard limits', 'Largest increase, street rate, time since move-in and last increase. Nothing goes over them, your own edits included.'],
              ['Undo', '“Undo 214” cancels before a notice, sends a correction after one, or restores the old rent. Everything is logged.']].map(([h, p]) => (
              <li key={h} className="rounded-2xl border border-stone-200 bg-white p-5"><h3 className="font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></li>))}
          </ul>
        </section>

        <section aria-labelledby="data" className="mx-auto max-w-6xl px-5 pb-16">
          <div className="rounded-2xl border border-stone-200 bg-white p-6">
            <h2 id="data" className="text-2xl font-semibold tracking-tight">Your data stays yours</h2>
            <p className="mt-2 max-w-3xl text-stone-700">Your rents, occupancy and results set your prices and nobody else&apos;s. We never pool data across operators or train shared pricing models on it. Tenant names and contact details never go to the AI, and you can export or erase a tenant&apos;s data on request.</p>
          </div>
        </section>

        <section aria-labelledby="check" className="border-y border-stone-200 bg-white py-16">
          <div className="mx-auto grid max-w-6xl gap-8 px-5 lg:grid-cols-2">
            <div>
              <h2 id="check" className="text-2xl font-semibold tracking-tight">See your own number in a minute</h2>
              <p className="mt-2 text-stone-700">Upload a rent roll (CSV or Excel). The free check uses the same pricing engine with balanced limits and tells you what you could add, what the full gap is, and which units matter most. It runs entirely in your browser.</p>
              <Link href="/rent-check" className="mt-5 inline-block rounded-xl bg-teal-700 px-5 py-3 font-medium text-white hover:bg-teal-800">Check your rents free</Link>
            </div>
            <figure className="rounded-2xl border border-stone-200 bg-stone-50 p-5">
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
            {[['Works with your team', 'When a high-risk tenant gets a notice, it can tell your CRM or another AI employee so someone calls them. Other systems can tell it when a tenant falls behind or asks to leave. Signed webhooks, documented events.'],
              ['Seasonal timing', 'It learns which months your move-outs peak at each site and starts increases after them, or waits for a better month, and tells you why.'],
              ['Notices that keep tenants', 'Letters always show the rents, the date and how to contact you. Optionally they add true facts you approve about your facility, and it tests plain against value-framed letters to see which keeps more tenants.']].map(([h, p]) => (
              <div key={h} className="rounded-2xl border border-stone-200 bg-white p-5"><h3 className="font-semibold">{h}</h3><p className="mt-1 text-sm text-stone-700">{p}</p></div>))}
          </div>
        </section>

        <section id="faq" aria-labelledby="faq-h" className="mx-auto max-w-3xl px-5 pb-20">
          <h2 id="faq-h" className="text-2xl font-semibold tracking-tight">Questions</h2>
          <div className="mt-6 divide-y divide-stone-200 rounded-2xl border border-stone-200 bg-white">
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
          <span>© {new Date().getFullYear()} {PRODUCT.name}</span>
          <span>TODO: company details, privacy policy and terms links</span>
        </div>
      </footer>
    </div>
  );
}
