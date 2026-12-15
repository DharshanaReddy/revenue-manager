'use client';
import { useActionState, useEffect, useState } from 'react';
import { Button, Field } from '@/components/ui.tsx';
import { addSiteAction, noticeAction, planAction, switchOnAction, uploadAction, wordingAction, type Res } from './actions.ts';

function Msg({ r }: { r: Res }) {
  if (!r) return null;
  return (
    <div role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>
      <p>{r.text}</p>
      {r.errors && <ul className="mt-1 max-h-60 list-disc overflow-y-auto pl-5 text-xs">{r.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>}
    </div>
  );
}

export function AddSite() {
  const [r, act, busy] = useActionState(addSiteAction, null);
  const [tz, setTz] = useState('UTC');
  useEffect(() => { setTz(Intl.DateTimeFormat().resolvedOptions().timeZone); }, []);
  const v = r && !r.ok ? r.values ?? {} : {};
  return (
    <form key={JSON.stringify(r)} action={act} className="grid gap-3 sm:grid-cols-2">
      <Field label="Site name" name="name" required maxLength={120} defaultValue={v.name} />
      <Field label="Site ID in your files" name="externalId" required maxLength={60} defaultValue={v.externalId} hint="The value in the site_id column of your CSVs" />
      <Field label="Address" name="address" required maxLength={300} defaultValue={v.address} />
      <Field label="Time zone" name="timeZone" required defaultValue={v.timeZone ?? tz} key={tz} />
      <Field label="State (for notice rules)" name="jurisdiction" required maxLength={60} defaultValue={v.jurisdiction} hint="For example TX or CA." />
      <Field label="Contact details for tenant letters" name="contact" required maxLength={200} defaultValue={v.contact} />
      <div className="flex items-center gap-3 sm:col-span-2"><Button disabled={busy}>Add site</Button><Msg r={r} /></div>
    </form>
  );
}

export function NoticePeriod({ siteId, days }: { siteId: string; days: number | null }) {
  const [r, act, busy] = useActionState(noticeAction, null);
  return (
    <form action={act} className="flex flex-wrap items-end gap-3 text-sm">
      <input type="hidden" name="siteId" value={siteId} />
      <Field label="Notice period (days)" name="days" type="number" min={1} max={365} required defaultValue={days ?? undefined} />
      <label className="flex max-w-md items-start gap-2 pb-2"><input type="checkbox" name="ack" required className="mt-1" />I have checked the notice rules that apply at this site. This tool doesn&apos;t give legal advice.</label>
      <Button variant="secondary" disabled={busy}>Confirm</Button>
      <Msg r={r} />
    </form>
  );
}

export interface Wording { jurisdiction: string; kind: 'increase' | 'correction'; subject: string; greeting: string; closing: string; requiredWording: string; version: number | null }
export function WordingForm({ w }: { w: Wording }) {
  const [r, act, busy] = useActionState(wordingAction, null);
  const area = (name: keyof Wording, label: string, rows: number, max: number) => (
    <label className="flex flex-col gap-1 text-sm"><span className="font-medium">{label}</span><textarea name={name} defaultValue={String(w[name] ?? '')} rows={rows} maxLength={max} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
  );
  return (
    <form action={act} className="space-y-2">
      <input type="hidden" name="jurisdiction" value={w.jurisdiction} />
      <input type="hidden" name="kind" value={w.kind} />
      <Field label="Subject" name="subject" required maxLength={150} defaultValue={w.subject} />
      {area('greeting', 'Greeting', 2, 1000)}
      {area('requiredWording', 'Wording your jurisdiction requires (from your adviser)', 3, 4000)}
      {area('closing', 'Closing', 2, 1000)}
      <div className="flex items-center gap-3"><Button variant="secondary" disabled={busy}>Save wording</Button><Msg r={r} /></div>
    </form>
  );
}

export function Upload({ today }: { today: string }) {
  const [r, act, busy] = useActionState(uploadAction, null);
  const file = (name: string, label: string, hint: string) => (
    <label className="flex flex-col gap-1 text-sm"><span className="font-medium text-stone-800">{label}</span><input type="file" name={name} accept=".csv,text/csv" className="text-sm" /><span className="text-xs text-stone-500">{hint}</span></label>
  );
  return (
    <form action={act} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-3">
        {file('units', 'Units', 'Every unit, let or empty')}
        {file('leases', 'Leases', 'All current leases for the sites in the file')}
        {file('history', 'Rent changes (optional)', 'Past increases, so recent ones are respected')}
      </div>
      <Field label="Date the files were exported" name="asOf" type="date" required max={today} defaultValue={today} />
      <div className="flex items-center gap-3"><Button disabled={busy}>{busy ? 'Checking…' : 'Upload'}</Button></div>
      <Msg r={r} />
    </form>
  );
}

export function SwitchOn() {
  const [r, act, busy] = useActionState(switchOnAction, null);
  return <form action={act} className="flex flex-wrap items-center gap-3"><Button disabled={busy}>Switch on the Revenue Manager</Button><span className="text-sm text-stone-600">Still in shadow mode: plans only, nothing sent.</span><Msg r={r} /></form>;
}

export function MakePlan() {
  const [r, act, busy] = useActionState(planAction, null);
  return <form action={act} className="flex flex-wrap items-center gap-3"><Button disabled={busy}>Make a plan now</Button><Msg r={r} />{r?.ok && <a href="/inbox" className="text-sm text-teal-700 underline">Open approvals</a>}</form>;
}

/** A CSV with just the header row, made in the browser. */
export function TemplateLink({ name, columns }: { name: string; columns: readonly string[] }) {
  return <a download={`${name}-template.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(columns.join(',') + '\n')}`} className="text-teal-700 underline">{name} template</a>;
}
