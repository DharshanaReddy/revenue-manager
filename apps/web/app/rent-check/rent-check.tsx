'use client';
import { useEffect, useRef, useState } from 'react';
import { ActivityChip, ApprovalCard, MessageBubble } from '@stowly/chat-ui';
import { CURRENCIES, FIELD_LABELS, FIELDS, formatMoney, TEMPLATE_CSV, type Currency, type DateOrder, type Mapping, type RentCheckResult } from '@stowly/core';
import { Button } from '@/components/ui.tsx';
import type { FromWorker, ToWorker } from './worker.ts';
import { summaryPdf } from './pdf.ts';

type Loaded = Extract<FromWorker, { kind: 'loaded' }>;
export const KEEP_KEY = 'stowly.rentCheck.kept';
const today = () => new Date().toISOString().slice(0, 10);
const localeFor = (c: Currency) => ({ GBP: 'en-GB', USD: 'en-US', EUR: 'en-IE', CAD: 'en-CA', AUD: 'en-AU', NZD: 'en-NZ', JPY: 'ja-JP' } as Record<Currency, string>)[c] ?? 'en-GB';

export function RentCheck() {
  const worker = useRef<Worker | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [mapping, setMapping] = useState<Mapping>({});
  const [currency, setCurrency] = useState<Currency>('GBP');
  const [dateOrder, setDateOrder] = useState<DateOrder>('DMY');
  const [result, setResult] = useState<{ r: RentCheckResult; ms: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const currencyRef = useRef<Currency>('GBP');
  useEffect(() => { currencyRef.current = currency; }, [currency]);

  useEffect(() => {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<FromWorker>) => {
      const m = e.data;
      setBusy(null);
      if (m.kind === 'error') { setError(m.message); return; }
      if (m.kind === 'loaded') {
        setLoaded(m); setMapping(m.mapping); setResult(null); setError(null);
        if (m.currencyHint) setCurrency(m.currencyHint);
        if (m.dateOrder) setDateOrder(m.dateOrder);
      }
      if (m.kind === 'result') { if ('problem' in m.result) setError(m.result.problem); else { setResult({ r: m.result, ms: m.elapsedMs }); setError(null); } }
      if (m.kind === 'kept') { sessionStorage.setItem(KEEP_KEY, JSON.stringify({ currency: currencyRef.current, rows: m.rows, savedAt: Date.now() })); setKept(true); }
    };
    worker.current = w;
    return () => w.terminate();
  }, []);
  const send = (m: ToWorker, label: string, transfer: Transferable[] = []) => { setBusy(label); setError(null); worker.current?.postMessage(m, transfer); };
  async function onFile(f: File | undefined) {
    if (!f) return;
    setResult(null); setKept(false);
    const bytes = await f.arrayBuffer();
    send({ kind: 'file', name: f.name, bytes }, 'Reading your file', [bytes]);
  }
  const run = () => { setKept(false); send({ kind: 'run', mapping, currency, dateOrder, today: today() }, 'Comparing with your street rates'); };

  return (
    <div className="mt-8 space-y-6">
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-dashed border-stone-300 bg-white p-5">
        <label className="cursor-pointer rounded-lg bg-teal-700 px-4 py-2 text-sm font-medium text-white hover:bg-teal-800">
          Choose a CSV or Excel file
          <input type="file" accept=".csv,.txt,.xlsx" className="sr-only" onChange={e => void onFile(e.target.files?.[0])} data-testid="file" />
        </label>
        <Button variant="secondary" onClick={() => { setResult(null); setKept(false); send({ kind: 'sample', today: today() }, 'Loading sample data'); }}>Try with sample data</Button>
        <a href={`data:text/csv;charset=utf-8,${encodeURIComponent(TEMPLATE_CSV)}`} download="rent-roll-template.csv" className="text-sm text-teal-700 underline">Download a template</a>
        <p className="w-full text-xs text-stone-500">Up to 10 MB and 20,000 rows. Columns with names, emails, phone numbers or addresses are ignored and never read.</p>
      </div>

      {busy && <ActivityChip label={busy} status="running" />}
      {error && <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p>}

      {loaded && (
        <section className="rounded-2xl border border-stone-200 bg-white p-5">
          <h2 className="font-semibold">Check the columns</h2>
          <p className="mt-1 text-sm text-stone-600">{loaded.rows.toLocaleString()} rows. I matched what I could; fix anything that&apos;s wrong.</p>
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {FIELDS.map(f => (
              <label key={f} className="flex flex-col gap-1 text-sm">
                <span className="font-medium">{FIELD_LABELS[f]}{(f === 'current_rent' || f === 'street_rate') && ' (required)'}</span>
                <select value={mapping[f] ?? ''} onChange={e => setMapping(m => ({ ...m, [f]: e.target.value === '' ? undefined : Number(e.target.value) }))} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5">
                  <option value="">Not in my file</option>
                  {loaded.headers.map((h, i) => (loaded.personal.includes(i) ? null : <option key={i} value={i}>{h || `Column ${i + 1}`}</option>))}
                </select>
              </label>
            ))}
            <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Currency</span>
              <select value={currency} onChange={e => setCurrency(e.target.value as Currency)} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5">{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
            <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Dates are written</span>
              <select value={dateOrder} onChange={e => setDateOrder(e.target.value as DateOrder)} className="rounded-lg border border-stone-300 bg-white px-2 py-1.5"><option value="DMY">day/month/year</option><option value="MDY">month/day/year</option></select></label>
          </div>
          {loaded.personal.length > 0 && <p className="mt-3 text-xs text-stone-500">Ignored as personal details: {loaded.personal.map(i => loaded.headers[i]).join(', ')}.</p>}
          <Button className="mt-4" onClick={run} disabled={!!busy}>Check my rents</Button>
        </section>
      )}

      {result && loaded && <Results r={result.r} rows={loaded.rows} ms={result.ms} kept={kept} onKeep={() => send({ kind: 'keep', mapping, currency, dateOrder }, 'Keeping the rows in this browser')} />}
    </div>
  );
}

function Results({ r, rows, ms, kept, onKeep }: { r: RentCheckResult; rows: number; ms: number; kept: boolean; onKeep: () => void }) {
  const locale = localeFor(r.currency), m = (n: number) => formatMoney(n, r.currency, locale);
  const [consent, setConsent] = useState(false);
  const max = Math.max(1, ...r.byType.map(t => t.gapMonthly));
  async function pdf() {
    const bytes = await summaryPdf(r, locale, new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date()));
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: 'application/pdf' }));
    const a = document.createElement('a'); a.href = url; a.download = 'rent-check-summary.pdf'; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }
  return (
    <section className="space-y-3" aria-live="polite">
      <div className="flex flex-wrap gap-1.5">
        <ActivityChip label={`Reading ${rows.toLocaleString()} rows`} status="done" />
        <ActivityChip label="Comparing with your street rates" scope={`${r.occupied} let units${ms >= 100 ? `, ${(ms / 1000).toFixed(1)}s` : ''}`} status="done" />
      </div>
      <MessageBubble from="ai">
        <p className="text-lg">About <strong>{m(r.addMonthly)}/month</strong> ({m(r.addYearly)}/year) you could add within a {r.maxIncreasePct}% cap.</p>
        <p className="text-stone-700">{r.belowMarket} of {r.occupied} tenants pay less than your street rate; with balanced limits, {r.priced} would get an increase.{!r.occupancyKnown && ' Occupancy unknown: no vacant units in the file.'}</p>
        <ApprovalCard title="Your rent check" state="open" buttons={[]} lines={[
          `+${m(r.addMonthly)}/month realistic, after caps and minimums`,
          `${m(r.gapMonthly)}/month total gap to your own street rates`,
          `${r.priced} increases, largest ${r.top[0] ? `+${m(r.top[0].delta)}` : 'none'}`,
        ]} />
      </MessageBubble>

      {r.byType.length > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <h3 className="font-semibold">Gap to street rate by size</h3>
          <svg role="img" aria-label="Monthly gap to street rate by unit size" viewBox={`0 0 600 ${r.byType.length * 34 + 10}`} className="mt-3 w-full">
            {r.byType.map((t, i) => {
              const w = Math.round((t.gapMonthly / max) * 380), a = Math.round((t.addMonthly / max) * 380);
              return (
                <g key={t.type} transform={`translate(0 ${i * 34 + 5})`}>
                  <text x="0" y="17" fontSize="13" fill="#44403c">{t.type}</text>
                  <rect x="110" y="4" width={Math.max(w, 1)} height="18" rx="3" fill="#ccfbf1" />
                  <rect x="110" y="4" width={Math.max(a, t.addMonthly ? 1 : 0)} height="18" rx="3" fill="#0f766e" />
                  <text x={Math.max(w, a) + 118} y="17" fontSize="12" fill="#57534e">+{m(t.addMonthly)} of {m(t.gapMonthly)}</text>
                </g>
              );
            })}
          </svg>
          <p className="mt-1 text-xs text-stone-500">Dark: what balanced increases would add. Light: the full gap to your street rate.</p>
        </div>
      )}

      {r.top.length > 0 && (
        <div className="rounded-2xl border border-stone-200 bg-white p-5">
          <h3 className="font-semibold">Top opportunities</h3>
          <table className="mt-2 w-full text-sm"><thead className="text-left text-xs text-stone-500"><tr><th className="py-1">Unit</th><th>Size</th><th className="text-right">Now</th><th className="text-right">Suggested</th><th className="text-right">Change</th></tr></thead>
            <tbody>{r.top.map(o => <tr key={o.unit} className="border-t border-stone-100"><td className="py-1">{o.unit}</td><td>{o.type}</td><td className="text-right tabular-nums">{m(o.current)}</td><td className="text-right tabular-nums">{m(o.proposed)}</td><td className="text-right tabular-nums">+{m(o.delta)}</td></tr>)}</tbody></table>
        </div>
      )}

      <div className="rounded-2xl border border-stone-200 bg-white p-5 text-sm">
        {r.skipped.length > 0 && <><h3 className="font-semibold">Left out</h3><ul className="mt-1 mb-3 list-disc pl-5 text-stone-700">{r.skipped.map(k => <li key={k.reason}>{k.count} {k.label}</li>)}</ul></>}
        <h3 className="font-semibold">Please read</h3>
        <ul className="mt-1 list-disc space-y-1 pl-5 text-stone-700">
          {r.assumptions.map(a => <li key={a}>{a}</li>)}
          <li>This is an estimate from your own street rates. It doesn&apos;t account for tenants who might move out; the full product forecasts that.</li>
          <li>No tenant was contacted and nothing was changed.</li>
        </ul>
      </div>

      <div className="flex flex-wrap items-start gap-4 rounded-2xl border border-stone-200 bg-white p-5">
        <Button variant="secondary" onClick={() => void pdf()}>Download PDF summary</Button>
        <div className="flex-1 space-y-2 text-sm">
          <p className="font-medium">Get this as a plan in chat</p>
          <label className="flex items-start gap-2"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} className="mt-1" />
            <span>Keep the unit, size, rent and date columns in this browser so I can import them after signing up. Names and contact details are never kept. Nothing is uploaded until you import.</span></label>
          <div className="flex gap-2">
            {consent && !kept && <Button onClick={onKeep}>Keep and sign up</Button>}
            {kept && <a href="/sign-up?from=rent-check" className="rounded-lg bg-teal-700 px-3.5 py-2 text-sm font-medium text-white">Continue to sign up</a>}
            {!consent && <a href="/sign-up" className="rounded-lg border border-stone-300 px-3.5 py-2 text-sm">Sign up without keeping anything</a>}
          </div>
        </div>
      </div>
      <EmailSummary r={r} />
    </section>
  );
}

/** Optional. Sends only the summary numbers, never the file, and only with consent. */
function EmailSummary({ r }: { r: RentCheckResult }) {
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | string>('idle');
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    if (f.get('consent') !== 'on') { setState('Tick the box to agree first.'); return; }
    setState('sending');
    const summary = { currency: r.currency, addMonthly: r.addMonthly, addYearly: r.addYearly, gapMonthly: r.gapMonthly, belowMarket: r.belowMarket, occupied: r.occupied, priced: r.priced, maxIncreasePct: r.maxIncreasePct };
    const res = await fetch('/api/rent-check/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: f.get('email'), summary }) });
    setState(res.ok ? 'sent' : ((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'That didn’t work. Try again later.');
  }
  if (state === 'sent') return <p className="text-sm text-emerald-800">Sent. Check your inbox.</p>;
  return (
    <form onSubmit={e => void submit(e)} className="flex flex-wrap items-end gap-2 rounded-2xl border border-stone-200 bg-white p-5 text-sm">
      <label className="flex flex-col gap-1"><span className="font-medium">Email me this summary</span><input name="email" type="email" required className="w-64 rounded-lg border border-stone-300 px-3 py-2" /></label>
      <label className="flex max-w-sm items-start gap-2"><input name="consent" type="checkbox" className="mt-1" /><span>Send me the headline numbers above (not my file). My email is used only for this message.</span></label>
      <Button variant="secondary" disabled={state === 'sending'}>Send</Button>
      {state !== 'idle' && state !== 'sending' && <p role="alert" className="w-full text-red-700">{state}</p>}
    </form>
  );
}
