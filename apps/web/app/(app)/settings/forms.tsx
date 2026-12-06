'use client';
import { useActionState, useState } from 'react';
import type { Settings } from '@stowly/core';
import { Button, Field } from '@/components/ui.tsx';
import { linkConfirmAction, linkStartAction, modeAction, pauseAction, prefAction, saveLimitsAction, type Result } from './actions.ts';

const Status = ({ r }: { r: Result }) => (r ? <p role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>{r.text}</p> : null);
const MODES = [
  ['shadow', 'Shadow', 'I make plans and answer questions, but nothing is sent to tenants.'],
  ['approve_all', 'Ask me first', 'I make a plan each week and wait for your approval.'],
  ['auto_within_guardrails', 'Automatic within limits', 'Low and medium-risk increases inside every limit go ahead without asking; high-risk ones wait for you. You still get the summary.'],
] as const;

export function ModeForm({ mode, isOwner }: { mode: Settings['mode']; isOwner: boolean }) {
  const [r, act, busy] = useActionState<Result, FormData>(modeAction, null);
  const [pick, setPick] = useState<string>(mode);
  return (
    <form action={act} className="space-y-3">
      <fieldset disabled={!isOwner || busy} className="space-y-2">
        <legend className="sr-only">Mode</legend>
        {MODES.map(([v, label, desc]) => (
          <label key={v} className="flex gap-3 rounded-lg border border-stone-200 p-3 has-checked:border-teal-700 has-checked:bg-teal-50/40">
            <input type="radio" name="mode" value={v} checked={pick === v} onChange={() => setPick(v)} className="mt-1" />
            <span><span className="font-medium">{label}</span><span className="block text-sm text-stone-600">{desc}</span></span>
          </label>
        ))}
        {pick === 'auto_within_guardrails' && mode !== pick && <Field label="Type ENABLE AUTO to confirm" name="typed" autoComplete="off" required pattern="ENABLE AUTO" />}
      </fieldset>
      {isOwner ? <Button disabled={busy || pick === mode}>Change mode</Button> : <p className="text-sm text-stone-600">Only an owner can change the mode.</p>}
      <Status r={r} />
    </form>
  );
}

export function PauseForm({ paused, canManage }: { paused: boolean; canManage: boolean }) {
  const [r, act, busy] = useActionState<Result, FormData>(pauseAction, null);
  if (!canManage) return <p className="text-sm text-stone-600">{paused ? 'Paused.' : 'Running.'}</p>;
  return (
    <form action={act} className="flex flex-wrap items-center gap-3" onSubmit={e => { if (!paused && !confirm('Pause everything? No new plans, notices or rent changes until you resume.')) e.preventDefault(); }}>
      {paused ? (
        <>
          <input type="hidden" name="do" value="resume" />
          <label className="text-sm">Approved increases on hold:{' '}
            <select name="held" className="rounded-lg border border-stone-300 px-2 py-1"><option value="keep">carry on with them</option><option value="cancel">cancel them</option></select>
          </label>
          <Button disabled={busy}>Resume</Button>
        </>
      ) : (<><input type="hidden" name="do" value="pause" /><Button variant="danger" disabled={busy}>Pause everything</Button><span className="text-sm text-stone-500">You can also reply STOP in any chat.</span></>)}
      <Status r={r} />
    </form>
  );
}

export function LimitsForm({ st, money, isOwner }: { st: Settings; money: { min: string; max: string }; isOwner: boolean }) {
  const [r, act, busy] = useActionState<Result, FormData>(saveLimitsAction, null);
  const n = (name: keyof Settings, label: string, step = '1', hint?: string) => <Field label={label} name={name} type="number" step={step} defaultValue={String(st[name])} required hint={hint} />;
  return (
    <form action={act} className="space-y-4">
      <fieldset disabled={!isOwner || busy} className="grid gap-4 sm:grid-cols-3">
        {n('max_increase_pct', 'Largest increase (%)', '0.01')}
        {n('gap_capture_pct', 'Share of the gap to market (%)', '0.01', 'How much of the difference to new-customer prices to close')}
        {n('occupancy_floor_pct', 'Occupancy floor (%)', '0.01', 'Smaller increases when a unit type is emptier than this')}
        <Field label="Smallest increase worth sending" name="min_increase_amount" inputMode="decimal" defaultValue={money.min} required />
        <Field label="Largest increase in money (optional)" name="max_increase_amount" inputMode="decimal" defaultValue={money.max} />
        {n('holdout_pct', 'Held back to measure (%)', '0.01', 'A random share kept at today’s rent to prove results')}
        {n('min_months_since_move_in', 'Months after move-in')}
        {n('min_months_between_increases', 'Months between increases')}
        {n('approval_expiry_days', 'Days a plan waits for approval')}
        {n('stale_after_days', 'Days before data counts as out of date')}
        <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Round new rents</span>
          <select name="price_format" defaultValue={st.price_format} className="rounded-lg border border-stone-300 bg-white px-3 py-2">
            <option value="whole">to whole amounts</option><option value="half">to halves</option><option value="any">not at all</option><option value="ending_95">to end in .95</option><option value="ending_99">to end in .99</option>
          </select></label>
        <fieldset className="text-sm"><legend className="font-medium">Move-out risk allowed</legend>
          <div className="mt-2 flex gap-3">{(['low', 'medium', 'high'] as const).map(b => <label key={b} className="flex items-center gap-1"><input type="checkbox" name="band" value={b} defaultChecked={st.risk_bands_allowed.includes(b)} />{b}</label>)}</div></fieldset>
        <div className="space-y-1 text-sm sm:col-span-3">
          <label className="flex items-center gap-2"><input type="checkbox" name="exclude_delinquent" defaultChecked={st.exclude_delinquent} />Leave out tenants who are behind on payments</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="exclude_on_active_promo" defaultChecked={st.exclude_on_active_promo} />Leave out tenants on a promotion</label>
          <label className="flex items-center gap-2"><input type="checkbox" name="align_to_billing_date" defaultChecked={st.align_to_billing_date} />Start new rents on the tenant’s billing date</label>
        </div>
      </fieldset>
      {isOwner && <Button disabled={busy}>Save limits</Button>}
      <Status r={r} />
    </form>
  );
}

export function PrefForm({ channel, timeZone, quietStart, quietEnd }: { channel: string; timeZone: string; quietStart: string; quietEnd: string }) {
  const [r, act, busy] = useActionState<Result, FormData>(prefAction, null);
  return (
    <form action={act} className="grid gap-4 sm:grid-cols-4">
      <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Message me by</span>
        <select name="channel" defaultValue={channel} className="rounded-lg border border-stone-300 bg-white px-3 py-2"><option value="whatsapp">WhatsApp</option><option value="sms">Text message</option><option value="email">Email</option><option value="in_app">Only in this app</option></select></label>
      <Field label="Time zone" name="timeZone" defaultValue={timeZone} required />
      <Field label="Quiet from" name="quietStart" type="time" defaultValue={quietStart} required />
      <Field label="Quiet until" name="quietEnd" type="time" defaultValue={quietEnd} required />
      <div className="sm:col-span-4 flex items-center gap-3"><Button disabled={busy}>Save</Button><span className="text-xs text-stone-500">At most one non-urgent message a day. Nothing during quiet hours.</span></div>
      <div className="sm:col-span-4"><Status r={r} /></div>
    </form>
  );
}

export function LinkForm() {
  const [started, start, starting] = useActionState<Result, FormData>(linkStartAction, null);
  const [done, confirm, confirming] = useActionState<Result, FormData>(linkConfirmAction, null);
  const [address, setAddress] = useState('');
  const [channel, setChannel] = useState<'whatsapp' | 'sms'>('whatsapp');
  return (
    <div className="mt-3 space-y-3">
      <form action={start} className="flex flex-wrap items-end gap-2">
        <label className="flex flex-col gap-1 text-sm"><span className="font-medium">Link a number for</span>
          <select name="channel" value={channel} onChange={e => setChannel(e.target.value === 'sms' ? 'sms' : 'whatsapp')} className="rounded-lg border border-stone-300 bg-white px-3 py-2"><option value="whatsapp">WhatsApp</option><option value="sms">Text messages</option></select></label>
        <Field label="Phone number" name="address" type="tel" placeholder="+44 7700 900123" value={address} onChange={e => setAddress(e.target.value)} required hint="International format, starting with +" />
        <Button variant="secondary" disabled={starting}>Send code</Button>
      </form>
      <Status r={started} />
      {started?.ok && (
        <form action={confirm} className="flex flex-wrap items-end gap-2">
          <input type="hidden" name="channel" value={channel} /><input type="hidden" name="address" value={address} />
          <Field label="6-digit code" name="code" inputMode="numeric" pattern="\d{6}" autoComplete="one-time-code" required />
          <Button disabled={confirming}>Link</Button>
        </form>
      )}
      <Status r={done} />
    </div>
  );
}
