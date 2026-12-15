'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { Mark } from '@/components/mark.tsx';
import { switchOrgAction } from './org-actions.ts';

const GROUPS: { label: string; items: [string, string][] }[] = [
  { label: 'Work', items: [['/chat', 'Chat'], ['/inbox', 'Approvals'], ['/tasks', 'Tasks']] },
  { label: 'Pricing', items: [['/street-rates', 'New-customer prices'], ['/competitors', 'Competitors'], ['/unit-mix', 'Unit mix']] },
  { label: 'Results', items: [['/report', 'Report'], ['/results', 'Results'], ['/history', 'History']] },
  { label: 'Setup', items: [['/setup', 'Getting started'], ['/settings', 'Settings']] },
];
const ALL = GROUPS.flatMap(g => g.items);

export interface SidebarProps { product: string; business: string; aiName: string; mode: string; paused: boolean; orgId: string; others: { id: string; name: string }[] }

export function Sidebar({ product, business, aiName, mode, paused, orgId, others }: SidebarProps) {
  const path = usePathname();
  const active = (href: string) => path === href || path.startsWith(`${href}/`);
  const modeLabel = paused ? 'Paused' : mode === 'shadow' ? 'Shadow mode' : mode === 'approve_all' ? 'Approval needed' : mode === 'auto' ? 'Automatic' : mode;
  return (
    <>
      {/* Wide screens: a fixed dark rail. */}
      <aside className="corrugated sticky top-0 hidden h-dvh w-60 shrink-0 flex-col bg-stone-950 text-stone-300 md:flex">
        <div className="flex items-center gap-2.5 px-5 pt-5 pb-4">
          <Mark />
          <span className="font-display text-[15px] leading-tight font-semibold tracking-wide text-white uppercase">{product}</span>
        </div>
        <div className="mx-3 rounded-md border border-stone-800 bg-stone-900/80 p-3">
          {others.length > 0 ? (
            <form action={switchOrgAction} className="flex items-center gap-1.5">
              <label className="sr-only" htmlFor="org-switch">Business</label>
              <select id="org-switch" name="orgId" defaultValue={orgId} className="min-w-0 flex-1 rounded-sm border border-stone-700 bg-stone-950 px-1.5 py-1 text-sm text-white">
                {others.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
              </select>
              <button className="rounded-sm border border-stone-700 px-2 py-1 text-xs text-stone-200 hover:border-stone-400">Open</button>
            </form>
          ) : <p className="truncate text-sm font-medium text-white">{business}</p>}
          <p className="mt-2 flex items-center gap-1.5 font-mono text-[11px] tracking-wide text-stone-400 uppercase">
            <span aria-hidden className={`size-1.5 rounded-full ${paused ? 'bg-red-500' : mode === 'shadow' ? 'bg-amber-400' : 'bg-emerald-500'}`} />{modeLabel}
          </p>
        </div>
        <nav aria-label="Main" className="mt-4 flex-1 space-y-5 overflow-y-auto px-3 pb-4">
          {GROUPS.map(g => (
            <div key={g.label}>
              <p className="label-caps px-2 pb-1.5 text-stone-500">{g.label}</p>
              <ul className="space-y-px">
                {g.items.map(([href, label]) => (
                  <li key={href}>
                    <Link href={href} aria-current={active(href) ? 'page' : undefined}
                      className={`relative flex items-center rounded-sm px-2 py-1.5 text-[14px] transition-colors ${active(href) ? 'bg-stone-800 font-medium text-white before:absolute before:inset-y-1 before:-left-3 before:w-[3px] before:rounded-r-sm before:bg-teal-500' : 'text-stone-300 hover:bg-stone-900 hover:text-white'}`}>
                      {label}
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="flex items-center gap-2.5 border-t border-stone-800 px-5 py-4">
          <span aria-hidden className="grid size-7 place-items-center rounded-sm bg-teal-600 font-display text-xs font-bold text-white">{aiName.slice(0, 1).toUpperCase()}</span>
          <div className="min-w-0 text-xs leading-tight">
            <p className="truncate font-medium text-white">{aiName}</p>
            <p className="truncate text-stone-500">AI employee · on duty</p>
          </div>
        </div>
      </aside>

      {/* Narrow screens: a compact bar with the same links. */}
      <div className="sticky top-0 z-10 bg-stone-950 text-stone-200 md:hidden">
        <div className="flex items-center gap-2 px-4 pt-3">
          <Mark className="size-6" />
          <span className="font-display text-sm font-semibold tracking-wide text-white uppercase">{product}</span>
          <span className="ml-auto truncate text-xs text-stone-400">{business}</span>
        </div>
        <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 py-2 text-sm">
          {ALL.map(([href, label]) => (
            <Link key={href} href={href} aria-current={active(href) ? 'page' : undefined}
              className={`rounded-sm px-2.5 py-1 whitespace-nowrap ${active(href) ? 'bg-teal-600 text-white' : 'text-stone-300'}`}>{label}</Link>
          ))}
        </nav>
      </div>
    </>
  );
}
