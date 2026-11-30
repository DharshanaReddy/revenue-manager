'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { markAppliedAction } from './actions.ts';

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
