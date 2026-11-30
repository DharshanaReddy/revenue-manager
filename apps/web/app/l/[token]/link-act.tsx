'use client';
import { useActionState, useRef } from 'react';
import { Parts, type ChatPart } from '@stowly/chat-ui';
import { Button, ErrorText } from '@/components/ui.tsx';
import { followLinkAction, type LinkState } from './actions.ts';

export function LinkAct({ token, label }: { token: string; label: string }) {
  const [state, act, busy] = useActionState<LinkState, FormData>(followLinkAction, null);
  const next = useRef<HTMLFormElement>(null);
  const tokenInput = useRef<HTMLInputElement>(null);
  if (!state) return <form action={act} className="mt-6"><input type="hidden" name="token" value={token} /><Button disabled={busy}>{busy ? 'Checking…' : label}</Button></form>;
  if ('error' in state) return <div className="mt-6"><ErrorText>{state.error}</ErrorText></div>;
  const press = (payload: string) => {
    const t = state.links[payload];
    if (!t || !next.current || !tokenInput.current) return;
    tokenInput.current.value = t;
    next.current.requestSubmit();
  };
  return (
    <div className="mt-6 flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-sm ring-1 ring-stone-200">
      {/* Only buttons backed by a fresh signed link are shown; anything else needs the app or a reply. */}
      <Parts parts={(state.parts as ChatPart[]).map(p => (p.type === 'card' ? { ...p, buttons: p.buttons.filter(b => state.links[b.payload]) } : p))} busy={busy} onPress={press} />
      <form ref={next} action={act} hidden><input ref={tokenInput} type="hidden" name="token" /></form>
    </div>
  );
}
