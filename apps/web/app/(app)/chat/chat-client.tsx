'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityChip, ChatHeader, MessageBubble, Parts, type ChatPart } from '@stowly/chat-ui';
import type { ThreadMessage } from '@/lib/thread.ts';

type Live = { id: string; text: string; running: string[]; chips: ChatPart[]; parts: ChatPart[] | null; error?: string };
const CHANNEL: Record<string, string> = { whatsapp: 'via WhatsApp', email: 'via email' };
// Only phrasings the exact-command reader understands, so they work even with the AI switched off.
const SUGGESTIONS = ['Show details', 'What if I cap at 7%?'];

export function ChatClient({ name, role, business, initial }: { name: string; role: string; business: string; initial: ThreadMessage[] }) {
  const [thread, setThread] = useState(initial);
  const [live, setLive] = useState<Live | null>(null);
  const [draft, setDraft] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const busy = !!live && !live.parts && !live.error;

  const refresh = useCallback(async () => {
    const r = await fetch('/api/chat', { cache: 'no-store' });
    if (r.status === 401) { location.href = '/sign-in'; return; }
    if (r.ok) setThread((await r.json() as { messages: ThreadMessage[] }).messages);
  }, []);

  // Decisions made on WhatsApp, email or the dashboard show up here too.
  useEffect(() => {
    if (busy) return;
    const t = setInterval(() => { if (document.visibilityState === 'visible') void refresh(); }, 5000);
    return () => clearInterval(t);
  }, [busy, refresh]);
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [thread, live]);

  async function send(text: string) {
    text = text.trim();
    if (!text || busy) return;
    const id = crypto.randomUUID();
    setDraft('');
    setLive({ id, text, running: [], chips: [], parts: null });
    try {
      const r = await fetch('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text, id }) });
      if (r.status === 401) { location.href = '/sign-in'; return; }
      if (!r.ok || !r.body) throw new Error(String(r.status));
      const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += value;
        const lines = buf.split('\n'); buf = lines.pop() ?? '';
        for (const l of lines.filter(Boolean)) {
          const ev = JSON.parse(l) as { t: 'start'; label: string } | { t: 'chip'; part: ChatPart & { type: 'activity' } } | { t: 'done'; parts: ChatPart[] } | { t: 'error'; message: string };
          setLive(x => {
            if (!x) return x;
            if (ev.t === 'start') return { ...x, running: [...x.running, ev.label] };
            if (ev.t === 'chip') return { ...x, running: x.running.filter(r => r !== ev.part.label), chips: [...x.chips, ev.part] };
            if (ev.t === 'done') return { ...x, running: [], parts: ev.parts };
            return { ...x, running: [], error: ev.message };
          });
        }
      }
    } catch {
      setLive(x => x && { ...x, running: [], error: 'I couldn’t reach the server. Check your connection; nothing was sent.' });
    }
  }

  // Once the reply has been typed out, fold it into the stored thread.
  useEffect(() => {
    if (!live?.parts) return;
    const words = live.parts.reduce((n, p) => n + (p.type === 'text' ? p.text.length : 0), 0);
    const t = setTimeout(() => { void refresh().then(() => setLive(null)); }, Math.min(4000, 400 + words * 4));
    return () => clearTimeout(t);
  }, [live?.parts, refresh]);

  const press = (payload: string) => void send(payload);
  return (
    <div className="mx-auto flex h-[calc(100dvh-8rem)] max-w-3xl flex-col overflow-hidden rounded-lg border border-stone-300 bg-stone-50 shadow-sm">
      <ChatHeader name={name} role={role} business={business} />
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4" aria-live="polite">
        {thread.length === 0 && !live && (
          <div className="mx-auto max-w-sm pt-10 text-center">
            <p className="label-caps text-stone-500">New conversation</p>
            <p className="mt-2 text-sm text-stone-600">Ask about your rents, or reply to a plan. Try one of the suggestions below.</p>
          </div>
        )}
        {thread.map(m => (
          <div key={m.id}>
            <MessageBubble from={m.role}>
              {m.role === 'owner' ? <p className="whitespace-pre-line">{textOf(m.parts)}</p> : <Parts parts={m.parts as ChatPart[]} locked={m.locked || !!live} onPress={press} />}
            </MessageBubble>
            {CHANNEL[m.channel] && <p className={`mt-1 font-mono text-[10px] tracking-wide text-stone-400 uppercase ${m.role === 'owner' ? 'text-right' : ''}`}>{CHANNEL[m.channel]}</p>}
          </div>
        ))}
        {live && (
          <>
            <MessageBubble from="owner"><p className="whitespace-pre-line">{live.text}</p></MessageBubble>
            <MessageBubble from="ai">
              {live.parts ? <Parts parts={live.parts} animate onPress={press} /> : (
                <>
                  {(live.chips.length > 0 || live.running.length > 0) && (
                    <div className="flex flex-wrap gap-1.5">
                      {live.chips.map((c, i) => c.type === 'activity' && <ActivityChip key={i} label={c.label} scope={c.scope} status="done" />)}
                      {live.running.map(l => <ActivityChip key={l} label={l} status="running" />)}
                    </div>
                  )}
                  {live.error ? <p className="text-red-700">{live.error}</p> : live.running.length === 0 && <p className="text-stone-400">…</p>}
                </>
              )}
            </MessageBubble>
          </>
        )}
        <div ref={end} />
      </div>
      <div className="border-t border-stone-200 bg-white p-3">
        <div className="mb-2 flex gap-2 overflow-x-auto">
          {SUGGESTIONS.map(s => <button key={s} type="button" disabled={busy} onClick={() => void send(s)} className="rounded-sm border border-stone-300 bg-stone-50 px-2.5 py-1 font-mono text-[11px] whitespace-nowrap text-stone-700 hover:border-stone-900 hover:text-stone-900 disabled:opacity-50">{s}</button>)}
        </div>
        <form onSubmit={e => { e.preventDefault(); void send(draft); }} className="flex gap-2">
          <label htmlFor="msg" className="sr-only">Message {name}</label>
          <input id="msg" value={draft} onChange={e => setDraft(e.target.value)} maxLength={2000} autoComplete="off" placeholder={`Message ${name}…`}
            className="h-11 flex-1 rounded-md border border-stone-300 bg-white px-4 text-[15px] placeholder:text-stone-400 focus:border-stone-900 focus:outline-none" />
          <button disabled={busy || !draft.trim()} className="h-11 rounded-md bg-teal-700 px-5 text-sm font-semibold text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-teal-800 disabled:opacity-50">Send</button>
        </form>
      </div>
    </div>
  );
}
const textOf = (parts: unknown[]) => (parts as { type: string; text?: string }[]).map(p => p.text ?? '').join('\n');
