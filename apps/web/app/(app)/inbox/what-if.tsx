'use client';
import { useActionState, useState } from 'react';
import { formatMoney, type Currency } from '@stowly/core';
import { Button, Card, ErrorText, Stat } from '@/components/ui.tsx';
import { applyWhatIfAction, whatIfAction, type Result, type Tried, type WhatIfView } from './actions.ts';

/**
 * Try different limits against the current rent roll. Nothing is saved unless the owner applies it,
 * and applying always saves exactly the values that produced the numbers on screen.
 */
export function WhatIfPanel({ current, isOwner }: { current: Tried; isOwner: boolean }) {
  const [res, run, running] = useActionState<{ view?: WhatIfView; tried?: Tried; error?: string } | null, FormData>(whatIfAction, null);
  const [applied, apply, applying] = useActionState<Result, FormData>(applyWhatIfAction, null);
  // Controlled, so the fields keep what was tried (React resets uncontrolled forms after an action).
  const [v, setV] = useState({ max: String(current.max), gap: String(current.gap), floor: String(current.floor), bands: current.bands });
  const view = res?.view, tried = res?.tried;
  const order = (b: string[]) => (['low', 'medium', 'high'] as const).filter(x => b.includes(x)).join();
  const changed = !!tried && (Number(v.max) !== tried.max || Number(v.gap) !== tried.gap || Number(v.floor) !== tried.floor || order(v.bands) !== order(tried.bands));
  const m = (n: number) => (view ? formatMoney(n, view.currency as Currency, view.locale) : '');
  return (
    <Card title="What if…">
      <form action={run} className="flex flex-wrap items-end gap-4 text-sm">
        <Num name="max" label="Largest increase (%)" value={v.max} onChange={x => setV({ ...v, max: x })} min={0.01} max={50} />
        <Num name="gap" label="Share of the gap to market (%)" value={v.gap} onChange={x => setV({ ...v, gap: x })} min={0} max={100} />
        <Num name="floor" label="Occupancy floor (%)" value={v.floor} onChange={x => setV({ ...v, floor: x })} min={0} max={100} />
        <fieldset className="flex flex-col gap-1">
          <legend className="text-xs text-stone-500">Move-out risk allowed</legend>
          <div className="flex gap-3 py-1.5">{(['low', 'medium', 'high'] as const).map(b => (
            <label key={b} className="flex items-center gap-1">
              <input type="checkbox" name="band" value={b} checked={v.bands.includes(b)} onChange={e => setV({ ...v, bands: e.target.checked ? [...v.bands, b] : v.bands.filter(x => x !== b) })} />{b}
            </label>
          ))}</div>
        </fieldset>
        <Button variant="secondary" disabled={running}>{running ? 'Pricing…' : 'Try it'}</Button>
      </form>
      <ErrorText>{res?.error}</ErrorText>
      {view && tried && (
        <div className="mt-4 space-y-3 border-t border-stone-100 pt-4">
          <p className="text-sm text-stone-600">With a {tried.max}% limit, {tried.gap}% of the gap, a {tried.floor}% occupancy floor and {tried.bands.join(', ')} risk allowed:</p>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Stat label="Increases" value={String(view.count)} note={`now ${view.nowCount}`} />
            <Stat label="Extra per month" value={`+${m(view.extra)}`} note={`now +${m(view.nowExtra)}, after expected move-outs`} />
            <Stat label="Likely range" value={`${m(view.low)}–${m(view.high)}`} />
            <Stat label="Expected move-outs" value={`~${view.moveOuts.toFixed(1)}`} />
          </div>
          <p className="text-xs text-stone-500">Estimates use default move-out assumptions until your own results are in. A real plan also holds back a share of new tenants to measure results.</p>
          {isOwner && (
            <form action={apply} onSubmit={e => { if (!confirm(`Save a ${tried.max}% limit and make a new plan? The plan waiting now will be replaced; anything already approved stays as it is.`)) e.preventDefault(); }} className="flex flex-wrap items-center gap-3">
              <input type="hidden" name="max" value={tried.max} /><input type="hidden" name="gap" value={tried.gap} /><input type="hidden" name="floor" value={tried.floor} />
              {tried.bands.map(b => <input key={b} type="hidden" name="band" value={b} />)}
              <Button disabled={applying || changed}>Use these limits</Button>
              {changed && <span className="text-xs text-stone-500">You changed a value. Try it again first.</span>}
            </form>
          )}
          {applied && <p role="status" className={`text-sm ${applied.ok ? 'text-emerald-800' : 'text-red-700'}`}>{applied.text}</p>}
        </div>
      )}
    </Card>
  );
}
function Num({ name, label, value, onChange, min, max }: { name: string; label: string; value: string; onChange: (v: string) => void; min: number; max: number }) {
  return (
    <label className="flex flex-col gap-1"><span className="text-xs text-stone-500">{label}</span>
      <input name={name} type="number" step="0.01" min={min} max={max} value={value} onChange={e => onChange(e.target.value)} required className="w-28 rounded-lg border border-stone-300 px-2 py-1.5" />
    </label>
  );
}
