'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { saveOffersAction, type OfferRes } from './offer-actions.ts';

export interface OffersView {
  enabled: boolean; months: number | null; keep: number | null; move: boolean;
  counts: { offered: number; notOffered: number; accepted: number; confirmed: number };
  result: { status: string; offered: { n: number; rate: number }; notOffered: { n: number; rate: number }; diffPts: number; ci90: [number, number] };
}
const pct = (x: number) => `${(x * 100).toFixed(1)}%`;

/** Retention offers (D42): the owner chooses the terms; the engine prices each offer within them. */
export function Offers({ v }: { v: OffersView }) {
  const [r, act, busy] = useActionState<OfferRes, FormData>(saveOffersAction, null);
  const a = v.result;
  const f = r?.values ?? { enabled: v.enabled, prepayMonths: v.months, prepayKeepPct: v.keep, moveEnabled: v.move };
  return (
    <div className="space-y-4 text-sm">
      <p className="text-stone-600">After an increase notice goes out by email, medium- and high-risk tenants can be offered an alternative: a smaller increase if they pay some months in advance, or a move to a cheaper size that is free. Half of them, chosen at random, get no offer, so you can see whether offers help. Nothing changes for a tenant until you confirm, and they get a letter saying what was agreed.</p>
      <form key={JSON.stringify(r)} action={act} className="space-y-3">
        <label className="flex items-center gap-2"><input type="checkbox" name="enabled" defaultChecked={f.enabled} /> Make retention offers</label>
        <fieldset className="flex flex-wrap items-center gap-2">
          <legend className="sr-only">Prepay offer</legend>
          <span>Prepay offer: pay</span>
          <input name="months" type="number" min={1} max={24} defaultValue={f.prepayMonths ?? ''} className="w-16 rounded border border-stone-300 px-2 py-1" aria-label="Months to pay in advance" />
          <span>months in advance and pay</span>
          <input name="keep" type="number" min={0} max={99} step="0.01" defaultValue={f.prepayKeepPct ?? ''} className="w-20 rounded border border-stone-300 px-2 py-1" aria-label="Share of the increase still paid, in percent" />
          <span>% of the increase. Leave both empty for no prepay offer.</span>
        </fieldset>
        <label className="flex items-center gap-2"><input type="checkbox" name="move" defaultChecked={f.moveEnabled} /> Offer a move to a smaller size that is free, at its price for new customers, when that is below the new rent</label>
        <div className="flex items-center gap-2"><Button variant="secondary" disabled={busy}>Save</Button>{r && <span role="status" className={r.ok ? 'text-emerald-800' : 'text-red-700'}>{r.text}</span>}</div>
      </form>
      <div className="rounded-lg bg-stone-50 p-3">
        <p>{v.counts.offered} offered, {v.counts.notOffered} not offered (for comparison). {v.counts.accepted} waiting for you to confirm, {v.counts.confirmed} confirmed.</p>
        <p className="mt-1 text-stone-600">{a.status === 'not_enough_data'
          ? `Results need at least 40 tenants in each group to reach 90 days (now ${a.offered.n} and ${a.notOffered.n}).`
          : `Moved out within 90 days: ${pct(a.offered.rate)} of those offered, ${pct(a.notOffered.rate)} of those not offered (difference ${a.diffPts} points, 90% range ${a.ci90[0]} to ${a.ci90[1]}). ${a.status === 'offers_better' ? 'Offers made a clear difference.' : a.status === 'no_offers_better' ? 'Tenants without offers moved out less.' : 'No clear difference yet.'} Everyone offered counts, whether or not they accepted.`}</p>
      </div>
    </div>
  );
}
