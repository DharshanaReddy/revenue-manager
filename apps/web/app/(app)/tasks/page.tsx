import { desc, eq } from 'drizzle-orm';
import { formatMoney } from '@stowly/core';
import { s } from '@stowly/db';
import { getOrg } from '@stowly/workflows';
import { Card } from '@/components/ui.tsx';
import { asMember } from '@/lib/session.ts';
import { DoneButton, ReviewButtons } from './done-button.tsx';

export const dynamic = 'force-dynamic';
const KIND = { apply_rent: 'Change the rent in your system', restore_rent: 'Change the rent back in your system', mail_notice: 'Post the notice letter', fresh_data: 'Upload fresh data', review_signal: 'Decide: undo or keep this increase' } as const;
const SIGNAL: Record<string, string> = { delinquent: 'The tenant fell behind on payments after their notice.', move_out_requested: 'The tenant asked to move out after their notice.', complaint_logged: 'The tenant logged a complaint after their notice.' };

/** Things only a person can do: rent changes in systems we can't write to, and posted letters. */
export default async function Tasks() {
  const d = await asMember(async c => {
    const org = await getOrg(c);
    const tasks = await c.o.tx.select({ t: s.manualTask, r: s.recommendation, u: s.unit }).from(s.manualTask)
      .leftJoin(s.recommendation, eq(s.recommendation.id, s.manualTask.recommendationId)).leftJoin(s.unit, eq(s.unit.id, s.recommendation.unitId))
      .where(eq(s.manualTask.status, 'open')).orderBy(desc(s.manualTask.createdAt));
    return { org, tasks };
  });
  const money = (n: number) => formatMoney(n, d.org.currency, d.org.locale);
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-semibold">Tasks</h1>
      <Card>
        {d.tasks.length === 0 ? <p className="text-stone-600">Nothing to do by hand right now.</p> : (
          <ul className="divide-y divide-stone-100">{d.tasks.map(({ t, r, u }) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
              <div>
                <p className="font-medium">{KIND[t.kind]}{u ? ` · unit ${u.externalId}` : ''}</p>
                {t.kind === 'review_signal' && <p className="text-sm text-stone-600">{SIGNAL[(t.detail as { signal?: string } | null)?.signal ?? ''] ?? 'Another system flagged this tenant.'} Undo sends a correction letter.</p>}
                {r && t.kind !== 'review_signal' && <p className="text-sm text-stone-600">{t.kind === 'restore_rent' ? `Set it back to ${money(r.currentRent)}` : `Set it to ${money(r.proposedRent)} from ${r.effectiveDate ?? 'the effective date'}`}</p>}
              </div>
              {r && t.kind === 'apply_rent' && <DoneButton recId={r.id} />}
              {r && t.kind === 'review_signal' && <ReviewButtons taskId={t.id} recId={r.id} />}
            </li>
          ))}</ul>
        )}
      </Card>
    </div>
  );
}
