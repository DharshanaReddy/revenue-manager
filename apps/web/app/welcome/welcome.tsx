'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CURRENCIES, type Currency, type KeptRow } from '@stowly/core';
import { Button, ErrorText, Field } from '@/components/ui.tsx';
import { createBusinessAction, importKeptAction } from './actions.ts';

const KEEP_KEY = 'stowly.rentCheck.kept';
type Kept = { currency: Currency; rows: KeptRow[]; savedAt: number };

export function Welcome({ hasBusiness, another = false }: { hasBusiness: boolean; another?: boolean }) {
  const router = useRouter();
  const [err, setErr] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [done, setDone] = useState(hasBusiness);
  const [kept, setKept] = useState<Kept | null>(null);
  const [tz, setTz] = useState('UTC');
  useEffect(() => {
    setTz(Intl.DateTimeFormat().resolvedOptions().timeZone);
    try { const k = JSON.parse(sessionStorage.getItem(KEEP_KEY) ?? 'null') as Kept | null; if (k?.rows?.length) setKept(k); } catch { /* ignore */ }
  }, []);

  if (!done) return (
    <main className="mx-auto mt-12 max-w-lg px-6">
      <h1 className="text-2xl font-semibold">{another ? 'Add another business' : 'Add your business'}</h1>
      <p className="mt-2 text-stone-600">{another ? 'It is kept completely separate from your other businesses: its own data, settings and team. Switch between them at the top of any page.' : 'You can add more sites later. If your team already uses this, ask an owner to add you instead.'}</p>
      <form onSubmit={async e => {
        e.preventDefault();
        setCreating(true); setErr(null);
        const r = await createBusinessAction(null, new FormData(e.currentTarget));
        setCreating(false);
        if (r) setErr(r); else setDone(true);
      }} className="mt-6 grid gap-4">
        {another && <input type="hidden" name="another" value="1" />}
        <Field label="Business name" name="name" required maxLength={120} />
        <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Currency</span>
          <select name="currency" defaultValue={kept?.currency ?? 'USD'} className="rounded-lg border border-stone-300 bg-white px-3 py-2">{CURRENCIES.map(c => <option key={c}>{c}</option>)}</select></label>
        <Field label="First site's name" name="siteName" required maxLength={120} />
        <Field label="Site address" name="address" required maxLength={300} />
        <Field label="Time zone" name="timeZone" required value={tz} onChange={e => setTz(e.target.value)} />
        <Field label="State (for notice rules)" name="jurisdiction" required maxLength={60} hint="For example TX or CA. You confirm notice periods and wording on the Getting started page before anything reaches tenants." />
        <Field label="Contact details for tenant letters" name="contact" required maxLength={200} hint="For example the office phone number or email" />
        <ErrorText>{err}</ErrorText>
        <Button disabled={creating}>Continue</Button>
      </form>
    </main>
  );
  return <ImportStep kept={kept} onSkip={() => router.push('/setup')} />;
}

function ImportStep({ kept, onSkip }: { kept: Kept | null; onSkip: () => void }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (!kept) return (
    <main className="mx-auto mt-12 max-w-lg px-6">
      <h1 className="text-2xl font-semibold">Your business is set up</h1>
      <p className="mt-2 text-stone-600">You&apos;re in shadow mode. Next, upload your rent roll from your storage software, confirm notice periods and save your letter wording.</p>
      <Button className="mt-6" onClick={onSkip}>Get started</Button>
    </main>
  );
  const hasArrears = kept.rows.some(r => r.delinquent !== null);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    const r = await importKeptAction({ rows: kept!.rows, billing: f.get('billing') as 'first' | 'move_in' | 'unknown', arrears: hasArrears ? 'from_file' : (f.get('arrears') as 'none' | 'unsure') });
    setBusy(false);
    if (r) { setError(r); return; }
    sessionStorage.removeItem(KEEP_KEY);
    router.push('/inbox');
  }
  return (
    <main className="mx-auto mt-12 max-w-lg px-6">
      <h1 className="text-2xl font-semibold">Import your rent check</h1>
      <p className="mt-2 text-stone-600">{kept.rows.length} units from the file you checked are kept in this browser. Import them to get a first plan in shadow mode. Names and contact details were never kept; you&apos;ll upload a full rent roll before anything reaches tenants.</p>
      <form onSubmit={e => void submit(e)} className="mt-6 space-y-4 text-sm">
        <fieldset><legend className="font-medium">When do tenants pay?</legend>
          {[['first', 'On the 1st of the month'], ['move_in', 'On the day of the month they moved in'], ['unknown', "I'm not sure (those tenants are skipped until you upload billing days)"]].map(([v, l]) => (
            <label key={v} className="mt-1 flex items-center gap-2"><input type="radio" name="billing" value={v} required />{l}</label>))}
        </fieldset>
        {!hasArrears && (
          <fieldset><legend className="font-medium">Your file had no payment column. Is anyone behind on payments?</legend>
            <label className="mt-1 flex items-center gap-2"><input type="radio" name="arrears" value="none" required />No one in this file is behind</label>
            <label className="mt-1 flex items-center gap-2"><input type="radio" name="arrears" value="unsure" />I&apos;m not sure (those tenants are skipped until you upload payment status)</label>
          </fieldset>
        )}
        <ErrorText>{error}</ErrorText>
        <div className="flex gap-3">
          <Button disabled={busy}>{busy ? 'Importing…' : 'Import and make a plan'}</Button>
          <Button type="button" variant="secondary" onClick={() => { sessionStorage.removeItem(KEEP_KEY); onSkip(); }}>Don&apos;t import; delete the kept rows</Button>
        </div>
      </form>
    </main>
  );
}
