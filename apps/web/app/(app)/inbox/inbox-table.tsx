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

  if (!rows.length) return <p className="rounded-xl border border-stone-200 bg-white p-5 text-stone-600">{total ? 'Nothing matches these filters.' : 'Nothing is waiting for approval.'}</p>;
  return (
    <div className="space-y-3">
      {canDecide && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-stone-200 bg-white p-3 text-sm">
          <span className="mr-auto text-stone-600">{what}: +{money(sum)}/month before move-outs</span>
          <form action={approveForm} onSubmit={e => { if (!confirm(`Approve ${chosen.length} increase${chosen.length === 1 ? '' : 's'} (+${money(sum)}/month before move-outs)? Each tenant gets a notice first.`)) e.preventDefault(); }}>
            {chosen.map(r => <input key={r.id} type="hidden" name="id" value={r.id} />)}
            <Button disabled={busy}>Approve {what}</Button>
          </form>
          <form action={rejectForm} className="flex gap-2" onSubmit={e => { if (!confirm(`Skip ${chosen.length} increase${chosen.length === 1 ? '' : 's'}?`)) e.preventDefault(); }}>
            {chosen.map(r => <input key={r.id} type="hidden" name="id" value={r.id} />)}
            <input name="reason" placeholder="Reason (optional)" maxLength={200} className="w-40 rounded-lg border border-stone-300 px-2 py-1.5" />
            <Button variant="secondary" disabled={busy}>Skip {what}</Button>
          </form>
        </div>
      )}
      {result && <p role="status" className={`text-sm ${result.ok ? 'text-emerald-800' : 'text-red-700'}`}>{result.text}</p>}
      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white">
        <table className="w-full text-sm">
          <thead className="border-b border-stone-200 bg-stone-50 text-left text-xs text-stone-500">
            <tr>
              {canDecide && <th className="w-8 p-2"><input type="checkbox" aria-label="Select all shown" checked={picked.size > 0 && picked.size === rows.length} onChange={e => setPicked(e.target.checked ? new Set(rows.map(r => r.id)) : new Set())} /></th>}
              <th className="p-2">Unit</th><th className="p-2">Site</th><th className="p-2 text-right">Now</th><th className="p-2 text-right">New</th><th className="p-2 text-right">Change</th><th className="p-2">Risk</th><th className="p-2" />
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
      <tr className="border-b border-stone-100 last:border-0">
        {canDecide && <td className="p-2"><input type="checkbox" aria-label={`Select unit ${r.unit}`} checked={picked} onChange={e => onPick(e.target.checked)} /></td>}
        <td className="p-2"><span className="font-medium">{r.unit}</span> <span className="text-stone-500">{r.type}</span></td>
        <td className="p-2 text-stone-600">{r.site}</td>
        <td className="p-2 text-right tabular-nums">{money(r.current)}</td>
        <td className="p-2 text-right font-medium tabular-nums">{money(r.proposed)}</td>
        <td className="p-2 text-right tabular-nums">+{money(r.delta)} <span className="text-stone-500">({(r.deltaBp / 100).toFixed(1)}%)</span></td>
        <td className="p-2"><Badge tone={RISK[r.risk]}>{r.risk}</Badge>{r.competitor && <> <Badge tone="amber">above a competitor</Badge></>}</td>
        <td className="p-2 text-right"><button type="button" onClick={onOpen} aria-expanded={open} className="text-teal-700 underline underline-offset-2">{open ? 'Close' : shadow || !canDecide ? 'Why' : 'Why / change'}</button></td>
      </tr>
      {open && (
        <tr className="border-b border-stone-100 bg-stone-50/60">
          <td colSpan={canDecide ? 8 : 7} className="space-y-3 p-3">
            <p className="text-stone-700">{r.explanation}</p>
            {r.competitor && <p className="text-sm text-amber-900">{r.competitor}</p>}
            {canDecide && (
              <div className="flex flex-wrap items-end gap-3">
                <form action={apForm}><input type="hidden" name="id" value={r.id} /><Button disabled={apBusy}>Approve</Button></form>
                <form action={editForm} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <label className="flex flex-col text-xs text-stone-500">New rent<input name="rent" inputMode="decimal" required defaultValue={(r.proposed / 10 ** exp).toFixed(exp)} className="w-28 rounded-lg border border-stone-300 px-2 py-1.5 text-sm text-stone-900" /></label>
                  <Button variant="secondary" disabled={editing}>Set and approve</Button>
                </form>
                <form action={rjForm} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={r.id} />
                  <label className="flex flex-col text-xs text-stone-500">Reason<input name="reason" maxLength={200} className="w-40 rounded-lg border border-stone-300 px-2 py-1.5 text-sm text-stone-900" /></label>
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
