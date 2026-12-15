import type { ComponentProps, ReactNode } from 'react';

export function Field({ label, hint, ...p }: { label: string; hint?: string } & ComponentProps<'input'>) {
  return (
    <label className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium text-stone-800">{label}</span>
      <input {...p} className="h-10 rounded-md border border-stone-300 bg-white px-3 text-[15px] shadow-[inset_0_1px_0_rgb(28_27_24/0.04)] placeholder:text-stone-400 focus:border-stone-900 focus:ring-0 focus:outline-none" />
      {hint && <span className="text-xs text-stone-500">{hint}</span>}
    </label>
  );
}

export function Button({ variant = 'primary', className = '', ...p }: { variant?: 'primary' | 'secondary' | 'danger' | 'ink' } & ComponentProps<'button'>) {
  const v = {
    primary: 'bg-teal-700 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.18)] hover:bg-teal-800',
    ink: 'bg-stone-900 text-white shadow-[inset_0_-2px_0_rgb(0_0_0/0.35)] hover:bg-stone-800',
    secondary: 'border border-stone-300 bg-white text-stone-900 hover:border-stone-900',
    danger: 'border border-red-300 bg-white text-red-800 hover:border-red-700 hover:bg-red-50',
  }[variant];
  return <button {...p} className={`inline-flex h-9 items-center justify-center gap-2 rounded-md px-3.5 text-sm font-semibold tracking-[0.01em] transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${v} ${className}`} />;
}

export function Card({ title, children, actions }: { title?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="rounded-lg border border-stone-200 bg-white">
      {(title || actions) && (
        <div className="flex items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
          {title && <h2 className="label-caps text-stone-700">{title}</h2>}
          {actions}
        </div>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

/** A headline figure: signage label above, ledger number below. */
export function Stat({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="min-w-0">
      <p className="label-caps text-stone-500">{label}</p>
      <p className="mt-1 text-xl leading-tight font-semibold text-stone-900 tabular-nums xl:text-2xl">{value}</p>
      {note && <p className="mt-0.5 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

/** A small tag with a status dot. */
export function Badge({ tone = 'stone', children }: { tone?: 'stone' | 'amber' | 'red' | 'green' | 'teal'; children: ReactNode }) {
  const t = {
    stone: ['border-stone-300 bg-stone-50 text-stone-700', 'bg-stone-400'],
    amber: ['border-amber-300 bg-amber-50 text-amber-900', 'bg-amber-500'],
    red: ['border-red-300 bg-red-50 text-red-800', 'bg-red-600'],
    green: ['border-emerald-200 bg-emerald-50 text-emerald-800', 'bg-emerald-500'],
    teal: ['border-teal-200 bg-teal-50 text-teal-900', 'bg-teal-600'],
  }[tone];
  return (
    <span className={`inline-flex items-center gap-1.5 rounded-sm border px-1.5 py-px font-mono text-[11px] font-medium tracking-wide uppercase ${t[0]}`}>
      <span aria-hidden className={`size-1.5 rounded-full ${t[1]}`} />{children}
    </span>
  );
}

/** The heading block at the top of every app page. */
export function PageHeader({ eyebrow, title, meta, children }: { eyebrow?: string; title: string; meta?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 border-b border-stone-300 pb-5">
      <div className="min-w-0">
        {eyebrow && <p className="label-caps text-teal-700">{eyebrow}</p>}
        <h1 className="mt-1 text-3xl font-semibold tracking-tight text-stone-900">{title}</h1>
        {meta && <div className="mt-1.5 text-sm text-stone-600">{meta}</div>}
      </div>
      {children && <div className="flex flex-wrap items-center gap-2">{children}</div>}
    </div>
  );
}

export function ErrorText({ children }: { children?: ReactNode }) {
  return children ? <p role="alert" className="border-l-2 border-red-600 pl-2 text-sm text-red-800">{children}</p> : null;
}
