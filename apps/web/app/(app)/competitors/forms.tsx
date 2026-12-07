'use client';
import { useActionState } from 'react';
import { Button, Field } from '@/components/ui.tsx';
import { addAction, importAction, removeAction, type Res } from './actions.ts';

const Msg = ({ r }: { r: Res }) => (r ? <p role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>{r.text}</p> : null);

export function AddPrice({ sizes, today }: { sizes: { id: string; label: string }[]; today: string }) {
  const [r, act, busy] = useActionState(addAction, null);
  const v = r && !r.ok ? r.values ?? {} : {};
  return (
    // Re-mounts after an error so the typed values come back instead of being cleared.
    <form key={JSON.stringify(r)} action={act} className="grid gap-3 sm:grid-cols-2">
      <label className="flex flex-col gap-1 text-sm">
        <span className="font-medium text-stone-800">Your size it compares with</span>
        <select name="unitTypeId" required defaultValue={v.unitTypeId ?? ''} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-[15px]">
          <option value="" disabled>Choose…</option>
          {sizes.map(s => <option key={s.id} value={s.id}>{s.label}</option>)}
        </select>
      </label>
      <Field label="Competitor" name="competitor" required maxLength={120} defaultValue={v.competitor} />
      <Field label="Their unit (optional)" name="description" maxLength={200} hint="For example “10×10 indoor, ground floor”" defaultValue={v.description} />
      <Field label="Monthly price" name="price" required inputMode="decimal" defaultValue={v.price} />
      <Field label="Date you saw it" name="seenOn" type="date" required max={today} defaultValue={v.seenOn ?? today} />
      <Field label="Where it came from" name="source" required maxLength={500} hint="Their web address, or a note such as “phone call”" defaultValue={v.source} />
      <div className="flex items-center gap-3 sm:col-span-2"><Button disabled={busy}>Save price</Button><Msg r={r} /></div>
    </form>
  );
}
export function Remove({ id }: { id: string }) {
  const [r, act, busy] = useActionState(removeAction, null);
  return <form action={act} className="inline-flex items-center gap-2"><input type="hidden" name="id" value={id} /><Button variant="secondary" disabled={busy} aria-label="Remove this price">Remove</Button>{r && !r.ok && <Msg r={r} />}</form>;
}
export function Upload() {
  const [r, act, busy] = useActionState(importAction, null);
  return (
    <form action={act} className="space-y-2">
      <label className="flex flex-col gap-1 text-sm"><span className="font-medium text-stone-800">CSV file</span><input type="file" name="file" accept=".csv,text/csv" required className="text-sm" /></label>
      <div className="flex items-center gap-3"><Button variant="secondary" disabled={busy}>Upload</Button></div>
      <Msg r={r} />
    </form>
  );
}
