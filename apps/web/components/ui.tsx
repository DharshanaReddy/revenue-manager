import type { ComponentProps, ReactNode } from 'react';

export function Field({ label, hint, ...p }: { label: string; hint?: string } & ComponentProps<'input'>) {
  return (
    <label className="flex flex-col gap-1 text-sm">
      <span className="font-medium text-stone-800">{label}</span>
      <input {...p} className="rounded-lg border border-stone-300 bg-white px-3 py-2 text-[15px] focus:border-teal-700 focus:ring-2 focus:ring-teal-700/20 focus:outline-none" />
      {hint && <span className="text-xs text-stone-500">{hint}</span>}
    </label>
  );
}
export function Button({ variant = 'primary', className = '', ...p }: { variant?: 'primary' | 'secondary' | 'danger' } & ComponentProps<'button'>) {
  const v = { primary: 'bg-teal-700 text-white hover:bg-teal-800', secondary: 'border border-stone-300 bg-white text-stone-800 hover:bg-stone-50', danger: 'border border-red-300 bg-white text-red-800 hover:bg-red-50' }[variant];
  return <button {...p} className={`rounded-lg px-3.5 py-2 text-sm font-medium disabled:opacity-50 ${v} ${className}`} />;
}
export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5">
      {(title || actions) && <div className="mb-3 flex items-center justify-between gap-3">{title && <h2 className="font-semibold">{title}</h2>}{actions}</div>}
      {children}
    </section>
  );
}
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div>
      <p className="text-xs text-stone-500">{label}</p>
      <p className="text-lg font-semibold tabular-nums">{value}</p>
      {note && <p className="text-xs text-stone-500">{note}</p>}
    </div>
  );
}
export function Badge({ tone = 'stone', children }: { tone?: 'stone' | 'amber' | 'red' | 'green' | 'teal'; children: ReactNode }) {
  const t = { stone: 'bg-stone-100 text-stone-700', amber: 'bg-amber-50 text-amber-900 ring-1 ring-amber-200', red: 'bg-red-50 text-red-800 ring-1 ring-red-200', green: 'bg-emerald-50 text-emerald-800 ring-1 ring-emerald-200', teal: 'bg-teal-50 text-teal-800 ring-1 ring-teal-200' }[tone];
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}
export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <p role="alert" className="text-sm text-red-700">{children}</p> : null;
}
