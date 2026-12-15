'use client';
import { useActionState, useState } from 'react';
import { exponentOf, formatMoney, type Currency } from '@stowly/core';
import { Badge, Button } from '@/components/ui.tsx';
import { approveAction, editAction, rejectAction, type Result } from './actions.ts';

export interface Row { id: string; unit: string; label: string; site: string; type: string; current: number; proposed: number; delta: number; deltaBp: number; risk: 'low' | 'medium' | 'high'; explanation: string; status: string; competitor?: string | undefined }
const RISK = { low: 'stone', medium: 'amber', high: 'red' } as const;

export function InboxTable({ rows, total, currency, locale, canDecide, shadow }: { rows: Row[]; total: number; currency: string; locale: string; canDecide: boolean; shadow: boolean }) {
  const money = (n: number) => formatMoney(n, currency as Currency, locale);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<string | null>(null);
  const [approved, approveForm, approving] = useActionState<Result, FormData>(approveAction, null);
  const [rejected, rejectForm, rejecting] = useActionState<Result, FormData>(rejectAction, null);
  const busy = approving || rejecting;
  const chosen = picked.size ? rows.filter(r => picked.has(r.id)) : rows;
  const sum = chosen.reduce((a, r) => a + r.delta, 0);
  const what = picked.size ? `${chosen.length} selected` : rows.length === total ? `all ${rows.length}` : `${rows.length} shown`;
  const result = approved ?? rejected;

  if (!rows.length) return <p className="rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-stone-600">{total ? 'Nothing matches these filters.' : 'Nothing is waiting for approval.'}</p>;
  return (
    <div className="space-y-3">
      {canDecide && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-stone-900 bg-stone-900 p-3 text-sm text-stone-200">
          <span className="mr-auto"><span className="label-caps text-stone-400">{what}</span> <span className="ml-2 font-mono text-base font-semibold text-white">+{money(sum)}</span><span className="text-stone-400">/month before move-outs</span></span>
          <form action={approveForm} onSubmit={e => { if (!confirm(`Approve ${chosen.length} increase${chosen.length === 1 ? '' : 's'} (+${money(sum)}/month before move-outs)? Each tenant gets a notice first.`)) e.preventDefault(); }}>
            {chosen.map(r => <input key={r.id} type="hidden" name="id" value={r.id} />)}
            <Button disabled={busy}>Approve {what}</Button>
          </form>
          <form action={rejectForm} className="flex gap-2" onSubmit={e => { if (!confirm(`Skip ${chosen.length} increase${chosen.length === 1 ? '' : 's'}?`)) e.preventDefault(); }}>
            {chosen.map(r => <input key={r.id} type="hidden" name="id" value={r.id} />)}
            <input name="reason" placeholder="Reason (optional)" maxLength={200} className="h-9 w-40 rounded-md border border-stone-700 bg-stone-800 px-2 text-white placeholder:text-stone-500" />
            <Button variant="secondary" disabled={busy}>Skip {what}</Button>
          </form>
        </div>
      )}
      {result && <p role="status" className={`text-sm ${result.ok ? 'text-emerald-800' : 'text-red-700'}`}>{result.text}</p>}
      <div className="overflow-x-auto rounded-lg border border-stone-200 bg-white">
        <table className="w-full text-sm">
          <thead className="label-caps border-b border-stone-300 bg-stone-50 text-left text-stone-500">
            <tr>
              {canDecide && <th className="w-8 py-2.5 pl-3"><input type="checkbox" aria-label="Select all shown" checked={picked.size > 0 && picked.size === rows.length} onChange={e => setPicked(e.target.checked ? new Set(rows.map(r => r.id)) : new Set())} /></th>}
              <th className="px-3 py-2.5">Unit</th><th className="px-3 py-2.5">Site</th><th className="px-3 py-2.5 text-right">Now</th><th className="px-3 py-2.5 text-right">New</th><th className="px-3 py-2.5 text-right">Change</th><th className="px-3 py-2.5">Risk</th><th className="px-3 py-2.5" />
            </tr>
          </thead>
          <tbody>
            {rows.map(r => (
              <RowView key={r.id} r={r} money={money} exp={exponentOf(currency as Currency)} canDecide={canDecide} shadow={shadow} picked={picked.has(r.id)} open={open === r.id}
                onPick={v => setPicked(p => { const n = new Set(p); if (v) n.add(r.id); else n.delete(r.id); return n; })} onOpen={() => setOpen(o => (o === r.id ? null : r.id))} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function RowView({ r, money, exp, canDecide, shadow, picked, open, onPick, onOpen }: { r: Row; money: (n: number) => string; exp: number; canDecide: boolean; shadow: boolean; picked: boolean; open: boolean; onPick: (v: boolean) => void; onOpen: () => void }) {
  const [edit, editForm, editing] = useActionState<Result, FormData>(editAction, null);
  const [ap, apForm, apBusy] = useActionState<Result, FormData>(approveAction, null);
  const [rj, rjForm, rjBusy] = useActionState<Result, FormData>(rejectAction, null);
  const res = edit ?? ap ?? rj;
  return (
    <>
      <tr className={`border-b border-stone-100 last:border-0 hover:bg-stone-50 ${open ? 'bg-stone-50' : ''}`}>
        {canDecide && <td className="py-2 pl-3"><input type="checkbox" aria-label={`Select unit ${r.unit}`} checked={picked} onChange={e => onPick(e.target.checked)} /></td>}
        <td className="px-3 py-2"><span className="unit-tag">{r.unit}</span> <span className="ml-1 font-mono text-xs text-stone-500">{r.type}</span></td>
        <td className="px-3 py-2 text-stone-600">{r.site}</td>
        <td className="px-3 py-2 text-right text-stone-500 tabular-nums">{money(r.current)}</td>
        <td className="px-3 py-2 text-right font-semibold tabular-nums">{money(r.proposed)}</td>
        <td className="px-3 py-2 text-right tabular-nums"><span className="text-emerald-700">+{money(r.delta)}</span> <span className="text-xs text-stone-400">{(r.deltaBp / 100).toFixed(1)}%</span></td>
        <td className="px-3 py-2"><Badge tone={RISK[r.risk]}>{r.risk}</Badge>{r.competitor && <> <Badge tone="amber">above a competitor</Badge></>}</td>
        <td className="px-3 py-2 text-right"><button type="button" onClick={onOpen} aria-expanded={open} className="text-sm font-medium whitespace-nowrap text-teal-700 underline decoration-teal-300 underline-offset-4 hover:decoration-teal-700">{open ? 'Close' : shadow || !canDecide ? 'Why' : 'Why / change'}</button></td>
      </tr>
      {open && (
        <tr className="border-b border-stone-200 bg-stone-50">
          <td colSpan={canDecide ? 8 : 7} className="space-y-3 border-l-[3px] border-l-teal-600 px-4 py-4">
            <p className="max-w-3xl text-stone-800">{r.explanation}</p>
            {r.competitor && <p className="text-sm text-amber-900">{r.competitor}</p>}
            {canDecide && (
              <div className="flex flex-wrap items-end gap-3">
                <form action={apForm}><input type="hidden" name="id" value={r.id} /><Button disabled={apBusy}>Approve</Button></form>
                <form action={editForm} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <label className="label-caps flex flex-col gap-1 text-stone-500">New rent<input name="rent" inputMode="decimal" required defaultValue={(r.proposed / 10 ** exp).toFixed(exp)} className="h-9 w-28 rounded-md border border-stone-300 bg-white px-2 font-mono text-sm tracking-normal text-stone-900 normal-case" /></label>
                  <Button variant="secondary" disabled={editing}>Set and approve</Button>
                </form>
                <form action={rjForm} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <label className="label-caps flex flex-col gap-1 text-stone-500">Reason<input name="reason" maxLength={200} className="h-9 w-40 rounded-md border border-stone-300 bg-white px-2 text-sm tracking-normal text-stone-900 normal-case" /></label>
                  <Button variant="danger" disabled={rjBusy}>Skip</Button>
                </form>
              </div>
            )}
            {res && <p role="status" className={`text-sm ${res.ok ? 'text-emerald-800' : 'text-red-700'}`}>{res.text}</p>}
          </td>
        </tr>
      )}
    </>
  );
}
