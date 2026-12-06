'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { keepAction, markAppliedAction, streetDoneAction, undoAction } from './actions.ts';

export function DoneButton({ recId }: { recId: string }) {
  const [res, act, busy] = useActionState(markAppliedAction, null);
  return (
    <form action={act} className="flex items-center gap-2" onSubmit={e => { if (!confirm('Have you changed the rent in your own system?')) e.preventDefault(); }}>
      <input type="hidden" name="id" value={recId} />
      {res && !res.ok && <span role="alert" className="text-sm text-red-700">{res.text}</span>}
      <Button variant="secondary" disabled={busy}>I&apos;ve done it</Button>
    </form>
  );
}

/** For an outside signal after the notice went out: the owner undoes (correction letter) or keeps the increase. */
export function ReviewButtons({ taskId, recId }: { taskId: string; recId: string }) {
  const [undo, undoAct, undoing] = useActionState(undoAction, null);
  const [keep, keepAct, keeping] = useActionState(keepAction, null);
  const res = undo ?? keep;
  return (
    <div className="flex items-center gap-2">
      {res && <span role="status" className={`text-sm ${res.ok ? 'text-emerald-800' : 'text-red-700'}`}>{res.text}</span>}
      <form action={undoAct} onSubmit={e => { if (!confirm('Undo this increase? The tenant will be sent a correction letter.')) e.preventDefault(); }}>
        <input type="hidden" name="id" value={recId} /><Button variant="danger" disabled={undoing || keeping}>Undo increase</Button>
      </form>
      <form action={keepAct}><input type="hidden" name="id" value={taskId} /><Button variant="secondary" disabled={undoing || keeping}>Keep it</Button></form>
    </div>
  );
}

export function StreetDoneButton({ id }: { id: string }) {
  const [res, act, busy] = useActionState(streetDoneAction, null);
  return (
    <form action={act} className="flex items-center gap-2" onSubmit={e => { if (!confirm('Have you changed this price in your own system?')) e.preventDefault(); }}>
      <input type="hidden" name="id" value={id} />
      {res && !res.ok && <span role="alert" className="text-sm text-red-700">{res.text}</span>}
      <Button variant="secondary" disabled={busy}>I&apos;ve done it</Button>
    </form>
  );
}
