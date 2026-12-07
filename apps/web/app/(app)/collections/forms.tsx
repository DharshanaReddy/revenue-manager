'use client';
import { useActionState, useState } from 'react';
import { renderReminder } from '@stowly/core';
import { Button, Field } from '@/components/ui.tsx';
import { decideAction, settingsAction, wordingAction, type Res } from './actions.ts';

const Msg = ({ r }: { r: Res }) => (r ? <span role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>{r.text}</span> : null);

export function Settings({ enabled, days, canSwitchOn }: { enabled: boolean; days: number[] | null; canSwitchOn: boolean }) {
  const [r, act, busy] = useActionState(settingsAction, null);
  const v = r && !r.ok ? r.values : undefined;
  return (
    <form key={JSON.stringify(r)} action={act} className="space-y-3 text-sm">
      <Field label="Days after the due date to send a reminder" name="days" defaultValue={v?.days ?? days?.join(', ') ?? ''} placeholder="for example 3, 10" hint="Up to 4, in order. Only the latest day reached is sent, so nobody gets several at once." />
      <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={v ? v.enabled === 'on' : enabled} disabled={!canSwitchOn && !enabled} />Suggest payment reminders</label>
      {!canSwitchOn && !enabled && <p className="text-xs text-stone-500">Save the reminder wording below first.</p>}
      <div className="flex items-center gap-3"><Button disabled={busy}>Save</Button><Msg r={r} /></div>
    </form>
  );
}

export interface WordingView { jurisdiction: string; subject: string; greeting: string; requiredWording: string; closing: string; saved: boolean }
/** The owner's wording; the factual lines are fixed. The preview is built in the browser with example figures. */
export function Wording({ w, example }: { w: WordingView; example: { amount: string; since: string; unit: string; contact: string } }) {
  const [r, act, busy] = useActionState(wordingAction, null);
  const init = r && !r.ok && r.values ? (r.values as unknown as WordingView) : w;
  const [draft, setDraft] = useState(init);
  const on = (k: keyof WordingView) => (e: { target: { value: string } }) => setDraft(d => ({ ...d, [k]: e.target.value }));
  return (
    <form key={JSON.stringify(r)} action={act} className="grid gap-4 text-sm lg:grid-cols-2">
      <div className="space-y-2">
        <input type="hidden" name="jurisdiction" value={w.jurisdiction} />
        <Field label="Subject" name="subject" defaultValue={init.subject} required maxLength={150} onChange={on('subject')} />
        <label className="flex flex-col gap-1"><span className="font-medium">Greeting</span><textarea name="greeting" defaultValue={init.greeting} rows={2} maxLength={1000} onChange={on('greeting')} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
        <label className="flex flex-col gap-1"><span className="font-medium">Anything your rules require (optional, from your adviser)</span><textarea name="requiredWording" defaultValue={init.requiredWording} rows={3} maxLength={4000} onChange={on('requiredWording')} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
        <label className="flex flex-col gap-1"><span className="font-medium">Closing</span><textarea name="closing" defaultValue={init.closing} rows={2} maxLength={1000} onChange={on('closing')} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
        <div className="flex flex-wrap items-center gap-3"><Button disabled={busy}>{w.saved ? 'Save new version' : 'These words are right: save'}</Button><Msg r={r} /></div>
      </div>
      <div>
        <p className="text-xs font-medium text-stone-500">Preview, with example figures</p>
        <p className="mt-1 text-sm font-medium">{draft.subject}</p>
        <pre className="mt-1 rounded-lg bg-stone-50 p-3 font-sans text-xs whitespace-pre-wrap">{renderReminder(draft, example)}</pre>
        <p className="mt-2 text-xs text-stone-500">The amount, the date it became due, the unit and your contact details come from your records and are always included.</p>
      </div>
    </form>
  );
}

export function Decide({ ids, label, send }: { ids: string[]; label: string; send: boolean }) {
  const [r, act, busy] = useActionState(decideAction, null);
  return (
    <form action={act} className="inline-flex items-center gap-2" onSubmit={e => { if (ids.length > 1 && !confirm(`${label}?`)) e.preventDefault(); }}>
      {ids.map(id => <input key={id} type="hidden" name="id" value={id} />)}
      <input type="hidden" name="do" value={send ? 'send' : 'skip'} />
      <Button variant={send ? 'primary' : 'secondary'} disabled={busy}>{label}</Button><Msg r={r} />
    </form>
  );
}
