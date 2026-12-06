'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { decideAction, enableAction, limitsAction, type Res } from './actions.ts';

const Msg = ({ r }: { r: Res }) => (r ? <span role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>{r.text}</span> : null);

export function Enable() {
  const [r, act, busy] = useActionState(enableAction, null);
  return <form action={act} className="flex items-center gap-3"><Button disabled={busy}>Switch on suggestions</Button><Msg r={r} /></form>;
}
export function Decide({ ids, label, approve }: { ids: string[]; label: string; approve: boolean }) {
  const [r, act, busy] = useActionState(decideAction, null);
  return (
    <form action={act} className="inline-flex items-center gap-2" onSubmit={e => { if (ids.length > 1 && !confirm(`${label}?`)) e.preventDefault(); }}>
      {ids.map(id => <input key={id} type="hidden" name="id" value={id} />)}
      <input type="hidden" name="do" value={approve ? 'approve' : 'skip'} />
      <Button variant={approve ? 'primary' : 'secondary'} disabled={busy}>{label}</Button><Msg r={r} />
    </form>
  );
}
export function Limits({ unitTypeId, min, max }: { unitTypeId: string; min: string; max: string }) {
  const [r, act, busy] = useActionState(limitsAction, null);
  return (
    <form action={act} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="unitTypeId" value={unitTypeId} />
      <label className="text-xs text-stone-500">Min <input name="min" defaultValue={min} inputMode="decimal" className="w-20 rounded border border-stone-300 px-1.5 py-1 text-sm text-stone-900" /></label>
      <label className="text-xs text-stone-500">Max <input name="max" defaultValue={max} inputMode="decimal" className="w-20 rounded border border-stone-300 px-1.5 py-1 text-sm text-stone-900" /></label>
      <Button variant="secondary" disabled={busy}>Save</Button><Msg r={r} />
    </form>
  );
}
