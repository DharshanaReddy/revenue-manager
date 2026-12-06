'use client';
import { useActionState } from 'react';
import { Button } from '@/components/ui.tsx';
import { chooseOfferAction, type OfferState } from './actions.ts';

export function Choose({ token, options }: { token: string; options: { kind: 'prepay' | 'move'; text: string }[] }) {
  const [r, act, busy] = useActionState<OfferState, FormData>(chooseOfferAction, null);
  if (r?.ok) return <p role="status" className="mt-6 rounded-lg bg-emerald-50 p-4 text-emerald-900">{r.text}</p>;
  return (
    <form action={act} className="mt-6 space-y-3">
      <input type="hidden" name="token" value={token} />
      {options.map((o, i) => (
        <label key={o.kind} className="flex gap-3 rounded-lg border border-stone-200 p-4">
          <input type="radio" name="kind" value={o.kind} required defaultChecked={i === 0} className="mt-1" />
          <span><strong>Option {i + 1}:</strong> {o.text}</span>
        </label>
      ))}
      {r && !r.ok && <p role="alert" className="text-sm text-red-700">{r.text}</p>}
      <Button disabled={busy}>Choose this option</Button>
    </form>
  );
}
