'use client';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityChip, ApprovalCard, ChatHeader, MessageBubble, ResultChip, TypedText } from '@stowly/chat-ui';
import type { DemoScript, DemoStep } from './demo-scripts.ts';

export interface DemoEmployee { id: string; name: string; role: string; tagline: string; active: boolean; icon: string }

/** One frame per visible change, with how long to hold it. */
type Frame = { step: number; sub: number; ms: number };
function framesOf(steps: DemoStep[]): Frame[] {
  const f: Frame[] = [];
  steps.forEach((s, i) => {
    if (s.kind === 'chips') s.chips.forEach((_, j) => { f.push({ step: i, sub: j * 2, ms: 650 }); f.push({ step: i, sub: j * 2 + 1, ms: 450 }); });
    else if (s.kind === 'results') s.items.forEach((_, j) => f.push({ step: i, sub: j, ms: 500 }));
    else f.push({ step: i, sub: 0, ms: s.kind === 'owner' ? 900 : s.kind === 'ai' || s.kind === 'followup' ? 600 + s.text.length * 14 : s.kind === 'card' ? 1600 : 900 });
  });
  return f;
}

function Conversation({ script, frame, animate }: { script: DemoScript; frame: number; animate: boolean }) {
  const frames = useMemo(() => framesOf(script.steps), [script]);
  const at = frames[Math.min(frame, frames.length - 1)]!;
  const shown = (i: number) => i < at.step || (i === at.step);
  const approved = script.steps.findIndex(s => s.kind === 'approved');
  return (
    <>
      {script.steps.map((s, i) => {
        if (!shown(i)) return null;
        const sub = i === at.step ? at.sub : Infinity;
        switch (s.kind) {
          case 'owner': return <MessageBubble key={i} from="owner"><p>{s.text}</p></MessageBubble>;
          case 'chips': return (
            <div key={i} className="flex flex-wrap gap-1.5">
              {s.chips.map((c, j) => (sub >= j * 2 ? <ActivityChip key={j} label={c.label} scope={c.scope} status={sub > j * 2 ? 'done' : 'running'} /> : null))}
            </div>
          );
          case 'ai': case 'followup': return <MessageBubble key={i} from="ai"><TypedText text={s.text} animate={animate && i === at.step} /></MessageBubble>;
          case 'card': return <ApprovalCard key={i} title={s.title} lines={s.lines} buttons={[{ label: s.button, payload: 'demo' }]} state={approved >= 0 && at.step >= approved ? 'approved' : 'open'} busy />;
          case 'approved': return null;
          case 'results': return <div key={i} className="flex flex-wrap gap-1.5">{s.items.map((r, j) => (sub >= j ? <ResultChip key={j} label={r} /> : null))}</div>;
        }
      })}
    </>
  );
}

/**
 * The scripted demo: plays when scrolled into view, holds at the end, then moves to the next active employee.
 * Click to switch, replay at any time. With reduced motion, shows the finished conversation.
 */
export function EmployeeDemo({ employees, scripts }: { employees: DemoEmployee[]; scripts: Record<string, DemoScript> }) {
  const active = employees.filter(e => e.active && scripts[e.id]);
  const [sel, setSel] = useState(active[0]?.id ?? employees[0]!.id);
  const [frame, setFrame] = useState(0);
  const [visible, setVisible] = useState(false);
  const [reduced, setReduced] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const script = scripts[sel];
  const frames = useMemo(() => (script ? framesOf(script.steps) : []), [script]);
  const done = frame >= frames.length - 1;

  useEffect(() => { setReduced(window.matchMedia('(prefers-reduced-motion: reduce)').matches); }, []);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const io = new IntersectionObserver(([e]) => setVisible(!!e?.isIntersecting), { threshold: 0.25 });
    io.observe(el);
    return () => io.disconnect();
  }, []);
  useEffect(() => { if (reduced) setFrame(frames.length - 1); }, [reduced, frames.length, sel]);
  useEffect(() => {
    if (!script || reduced || !visible) return;
    if (!done) { const t = setTimeout(() => setFrame(f => f + 1), frames[frame]!.ms); return () => clearTimeout(t); }
    // Hold the finished conversation, then move on to the next active employee (or stay if there is only one).
    if (active.length > 1) {
      const t = setTimeout(() => { const i = active.findIndex(e => e.id === sel); setSel(active[(i + 1) % active.length]!.id); setFrame(0); }, 5000);
      return () => clearTimeout(t);
    }
  }, [frame, done, visible, reduced, script, frames, active, sel]);

  const current = employees.find(e => e.id === sel)!;
  return (
    <div ref={box} className="grid gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <ul className="space-y-2" aria-label="AI employees">
        {employees.map(e => (
          <li key={e.id}>
            <button type="button" onClick={() => { setSel(e.id); setFrame(reduced ? Number.MAX_SAFE_INTEGER : 0); }} aria-pressed={sel === e.id}
              className={`flex w-full items-start gap-3 rounded-xl border p-4 text-left transition ${sel === e.id ? 'border-teal-700 bg-white shadow-sm' : 'border-stone-200 bg-white/60 hover:bg-white'} ${e.active ? '' : 'opacity-60'}`}>
              <span aria-hidden className={`grid size-10 shrink-0 place-items-center rounded-lg text-lg ${e.active ? 'bg-teal-700 text-white' : 'bg-stone-200 text-stone-500'}`}>{e.icon}</span>
              <span className="min-w-0">
                <span className="flex items-center gap-2 font-semibold text-stone-900">{e.role}{!e.active && <span className="rounded-full bg-stone-200 px-2 py-0.5 text-xs font-medium text-stone-600">Coming soon</span>}</span>
                <span className="block text-sm text-stone-600">{e.tagline}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <div className="flex min-h-[30rem] flex-col overflow-hidden rounded-2xl border border-stone-200 bg-stone-50 shadow-sm">
        <ChatHeader name={script?.aiName ?? current.name} role={current.role} business={script?.business ?? 'Example'} online={!!script} />
        <div className="flex-1 space-y-3 p-4" aria-live="polite" aria-label="Example conversation">
          {script ? <Conversation script={script} frame={Math.min(frame, frames.length - 1)} animate={!reduced} />
            : <MessageBubble from="ai"><p>The {current.role.toLowerCase()} is coming soon. It will work the same way: it finds the work, tells you what it plans, and waits for your OK.</p></MessageBubble>}
        </div>
        <div className="flex items-center justify-between border-t border-stone-200 bg-white px-4 py-2 text-xs text-stone-500">
          <span>Example conversation with made-up data</span>
          {script && <button type="button" onClick={() => setFrame(reduced ? frames.length - 1 : 0)} className="rounded-md px-2 py-1 font-medium text-teal-700 hover:bg-teal-50">↻ Replay</button>}
        </div>
      </div>
    </div>
  );
}
