'use client';
import { useEffect, useState, type ReactNode } from 'react';

/**
 * The chat's building blocks, shared by the product and the website demo.
 * Everything is drawn from typed parts; nothing renders model-written markup.
 */
export type ChatPart =
  | { type: 'activity'; label: string; scope: string; status: 'done' | 'running' }
  | { type: 'text'; text: string }
  | { type: 'card'; title: string; lines: string[]; buttons: { label: string; payload: string }[]; state: 'open' | 'approved' | 'skipped' | 'expired' | 'confirmed' | 'cancelled'; confirmationId?: string }
  | { type: 'result'; label: string }
  | { type: 'followup'; text: string }
  | { type: 'link'; label: string; path: string }
  | { type: 'label'; text: string };

const initials = (n: string) => n.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();

export function ChatHeader({ name, role, business, online = true }: { name: string; role: string; business: string; online?: boolean }) {
  return (
    <header className="flex items-center gap-3 border-b border-stone-200 bg-white px-4 py-3">
      <div className="relative">
        <div aria-hidden className="grid size-10 place-items-center rounded-full bg-teal-700 text-sm font-semibold text-white">{initials(name)}</div>
        <span className={`absolute -right-0.5 -bottom-0.5 size-3 rounded-full ring-2 ring-white ${online ? 'bg-emerald-500' : 'bg-stone-400'}`} aria-label={online ? 'Online' : 'Offline'} />
      </div>
      <div className="min-w-0">
        <p className="truncate font-semibold text-stone-900">{name}</p>
        <p className="truncate text-xs text-stone-500">{role} · AI employee · {business}</p>
      </div>
    </header>
  );
}

export function ActivityChip({ label, scope, status }: { label: string; scope?: string; status: 'running' | 'done' }) {
  return (
    <span className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-stone-100 px-2.5 py-1 text-xs text-stone-600">
      {status === 'running'
        ? <span aria-hidden className="size-3 animate-spin rounded-full border-2 border-stone-300 border-t-stone-600" />
        : <span aria-hidden className="text-emerald-600">✓</span>}
      <span className="truncate">{label}{scope ? ` · ${scope}` : ''}</span>
      <span className="sr-only">{status === 'running' ? 'in progress' : 'done'}</span>
    </span>
  );
}

export function MessageBubble({ from, children }: { from: 'owner' | 'ai'; children: ReactNode }) {
  return (
    <div className={`flex ${from === 'owner' ? 'justify-end' : 'justify-start'}`}>
      <div className={`flex max-w-[85%] flex-col gap-2 rounded-2xl px-4 py-2.5 text-[15px] leading-relaxed ${from === 'owner' ? 'rounded-br-md bg-teal-700 text-white' : 'rounded-bl-md bg-white text-stone-900 shadow-sm ring-1 ring-stone-200'}`}>
        {children}
      </div>
    </div>
  );
}

/** Types out text that is already final, for the feel of a reply being written. Respects reduced motion. */
export function TypedText({ text, animate }: { text: string; animate: boolean }) {
  const [n, setN] = useState(animate ? 0 : text.length);
  useEffect(() => {
    if (!animate || n >= text.length) return;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) { setN(text.length); return; }
    const t = setTimeout(() => setN(x => Math.min(text.length, x + 3)), 12);
    return () => clearTimeout(t);
  }, [n, text, animate]);
  return <p className="whitespace-pre-line">{text.slice(0, n)}<span className="sr-only">{text.slice(n)}</span></p>;
}

const STATE: Record<string, string> = { approved: 'Approved ✓', confirmed: 'Done ✓', skipped: 'Skipped', cancelled: 'Cancelled', expired: 'Expired' };

export function ApprovalCard({ title, lines, buttons, state, locked, busy, onPress }: { title: string; lines: string[]; buttons: { label: string; payload: string }[]; state: string; locked?: boolean; busy?: boolean; onPress?: (payload: string, label: string) => void }) {
  const open = state === 'open' && !locked;
  return (
    <div className="rounded-xl border border-stone-300 bg-white p-4 text-stone-900">
      <p className="font-semibold">{title}</p>
      {lines.length > 0 && <ul className="mt-2 space-y-1 text-sm text-stone-700">{lines.map(l => <li key={l} className="flex gap-2"><span aria-hidden className="text-stone-400">•</span>{l}</li>)}</ul>}
      {open && buttons.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2">
          {buttons.map((b, i) => (
            <button key={b.payload} type="button" disabled={busy} onClick={() => onPress?.(b.payload, b.label)}
              className={`rounded-lg px-3.5 py-1.5 text-sm font-medium disabled:opacity-50 ${i === 0 ? 'bg-teal-700 text-white hover:bg-teal-800' : 'border border-stone-300 text-stone-800 hover:bg-stone-50'}`}>
              {b.label}
            </button>
          ))}
        </div>
      )}
      {state !== 'open' && <p className="mt-3 text-sm font-medium text-stone-600">{STATE[state] ?? state}</p>}
    </div>
  );
}

export function ResultChip({ label }: { label: string }) {
  return <span className="inline-flex w-fit items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-800 ring-1 ring-emerald-200"><span aria-hidden>✓</span>{label}</span>;
}

/** Draws one AI message from its parts. `animate` types the text out; `locked` hides buttons on older cards. */
export function Parts({ parts, animate = false, locked = false, busy = false, onPress, linkTo = p => p }: { parts: ChatPart[]; animate?: boolean; locked?: boolean; busy?: boolean; onPress?: (payload: string, label: string) => void; linkTo?: (path: string) => string }) {
  const chips = parts.filter(p => p.type === 'activity');
  return (
    <>
      {chips.length > 0 && <div className="flex flex-wrap gap-1.5">{chips.map((c, i) => <ActivityChip key={i} label={c.label} scope={c.scope} status={c.status} />)}</div>}
      {parts.map((p, i) => {
        switch (p.type) {
          case 'activity': return null;
          case 'text': return <TypedText key={i} text={p.text} animate={animate} />;
          case 'followup': return <p key={i} className="text-stone-700">{p.text}</p>;
          case 'label': return <span key={i} className="w-fit rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-medium text-amber-900 ring-1 ring-amber-200">{p.text}</span>;
          case 'card': return <ApprovalCard key={i} {...p} locked={locked} busy={busy} onPress={onPress} />;
          case 'result': return <ResultChip key={i} label={p.label} />;
          case 'link': return <a key={i} href={linkTo(p.path)} className="w-fit text-sm font-medium text-teal-700 underline underline-offset-2 hover:text-teal-900">{p.label} →</a>;
        }
      })}
    </>
  );
}
