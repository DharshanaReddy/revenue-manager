'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { blackoutAction, type Result } from './actions.ts';

const M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export interface SeasonView { siteId: string; neutral: boolean; neutralReason: 'short_history' | 'no_move_outs' | null; months: number; minMonths: number; factors: number[]; high: number[]; blackout: number[] }

/** A site's move-out season, from its own history, and the months the owner wants avoided. */
export function Season({ v, isOwner }: { v: SeasonView; isOwner: boolean }) {
  const [r, act, busy] = useActionState<Result, FormData>(blackoutAction, null);
  const fromHistory = v.high.filter(m => !v.blackout.includes(m));
  return (
    <div className="space-y-2 text-sm">
      {v.neutral
        ? <p className="text-stone-600">{v.neutralReason === 'no_move_outs' ? 'Your data has no move-outs yet, so every month counts the same. Include past tenants in your uploads to see a season.' : `Not enough history yet (${v.months} of ${v.minMonths} months), so every month counts the same.`}</p>
        : (
          <div className="flex items-end gap-1" role="img" aria-label={`Move-outs by month; high: ${fromHistory.map(m => M[m - 1]).join(', ') || 'none'}`}>
            {v.factors.map((f, i) => (
              <div key={i} className="flex w-7 flex-col items-center gap-0.5">
                <div className={`w-4 rounded-sm ${v.high.includes(i + 1) ? 'bg-amber-500' : 'bg-stone-300'}`} style={{ height: `${Math.max(3, Math.min(48, f * 16))}px` }} />
                <span className="text-[10px] text-stone-500">{M[i]![0]}</span>
              </div>
            ))}
            <span className="ml-2 text-xs text-stone-600">{fromHistory.length ? `Move-outs peak in ${fromHistory.map(m => M[m - 1]).join(', ')}` : 'No month stands out'}</span>
          </div>
        )}
      {isOwner && (
        <form action={act} className="flex flex-wrap items-center gap-2">
          <input type="hidden" name="siteId" value={v.siteId} />
          <span className="text-stone-600">Never start increases in:</span>
          {M.map((m, i) => <label key={m} className="flex items-center gap-0.5 text-xs"><input type="checkbox" name="month" value={i + 1} defaultChecked={v.blackout.includes(i + 1)} />{m}</label>)}
          <Button variant="secondary" disabled={busy}>Save</Button>
          {r && <span role="status" className={r.ok ? 'text-emerald-800' : 'text-red-700'}>{r.text}</span>}
        </form>
      )}
    </div>
  );
}
