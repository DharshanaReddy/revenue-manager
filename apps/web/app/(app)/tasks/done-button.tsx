'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { keepAction, markAppliedAction, offerDecisionAction, streetDoneAction, undoAction } from './actions.ts';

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

/** The tenant chose a retention offer: confirm once it is arranged, or say it didn't happen. Both send the tenant a letter. */
export function OfferButtons({ offerId, done }: { offerId: string; done: string }) {
  const [res, act, busy] = useActionState(offerDecisionAction, null);
  return (
    <div className="flex items-center gap-2">
      {res && <span role="status" className={`text-sm ${res.ok ? 'text-emerald-800' : 'text-red-700'}`}>{res.text}</span>}
      <form action={act} onSubmit={e => { if (!confirm(`${done} The tenant will be sent a letter confirming it.`)) e.preventDefault(); }}>
        <input type="hidden" name="id" value={offerId} /><input type="hidden" name="happened" value="yes" /><Button disabled={busy}>Confirm</Button>
      </form>
      <form action={act} onSubmit={e => { if (!confirm("It didn't happen? The original new rent stands, and the tenant will be sent a letter saying so.")) e.preventDefault(); }}>
        <input type="hidden" name="id" value={offerId} /><input type="hidden" name="happened" value="no" /><Button variant="secondary" disabled={busy}>It didn&apos;t happen</Button>
      </form>
    </div>
  );
}
