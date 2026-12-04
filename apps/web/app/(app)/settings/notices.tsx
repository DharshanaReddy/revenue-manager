'use client';
import { useActionState, useState } from 'react';
import { Badge, Button, Field } from '@/components/ui.tsx';
import { approvePointsAction, previewAction, savePointsAction, saveTemplateAction, styleAction, suggestAction, type Res } from './notice-actions.ts';

const Msg = ({ r }: { r: Res }) => (r ? <span role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>{r.text}</span> : null);
export interface NoticeView {
  points: { text: string; approved: boolean }[]; mode: 'experiment' | 'plain' | 'value'; marketLine: boolean;
  template: { jurisdiction: string; subject: string; greeting: string; closing: string; requiredWording: string } | null;
}

/** Owner only: what goes in tenant letters besides the locked parts. */
export function Notices({ v }: { v: NoticeView }) {
  const [pts, setPts] = useState(() => { const p = v.points.map(x => x.text); while (p.length < 4) p.push(''); return p; });
  const [saved, save, saving] = useActionState(savePointsAction, null);
  const [appr, approve, approving] = useActionState(approvePointsAction, null);
  const [sty, setStyle, styling] = useActionState(styleAction, null);
  const [tpl, saveTpl, savingTpl] = useActionState(saveTemplateAction, null);
  const [sug, setSug] = useState<{ fact: string; suggestion: string; source: string }[] | null>(null);
  const [preview, setPreview] = useState<{ plain: string; value: string; unit: string } | null | 'none' | string>(null);
  const approved = v.points.length >= 2 && v.points.every(p => p.approved);
  return (
    <div className="space-y-6 text-sm">
      <section>
        <h3 className="font-medium">Value points {approved ? <Badge tone="green">approved</Badge> : v.points.length ? <Badge tone="amber">not approved</Badge> : null}</h3>
        <p className="mt-1 text-stone-600">2 to 4 true facts about your facility, such as &quot;24/7 CCTV&quot; or &quot;On-site manager on weekdays&quot;. Value-framed letters list them. Write only what is true today.</p>
        <form action={save} className="mt-2 space-y-2">
          {pts.map((p, i) => <input key={i} name="point" value={p} maxLength={120} onChange={e => setPts(x => x.map((y, j) => (j === i ? e.target.value : y)))} placeholder={i < 2 ? 'Required' : 'Optional'} className="w-full rounded-lg border border-stone-300 px-3 py-1.5" />)}
          <div className="flex flex-wrap items-center gap-2">
            <Button disabled={saving}>Save</Button>
            <Button type="button" variant="secondary" onClick={async () => { const r = await suggestAction(pts); setSug('error' in r ? null : r); }}>Suggest tidier wording</Button>
            <Msg r={saved} />
          </div>
        </form>
        {sug && (
          <ul className="mt-2 space-y-1 rounded-lg bg-stone-50 p-3">
            {sug.map((s, i) => <li key={i} className="flex items-center gap-2">{s.source === 'llm' ? <><span className="text-stone-500 line-through">{s.fact}</span> → <span>{s.suggestion}</span><button type="button" className="text-teal-700 underline" onClick={() => setPts(x => x.map(y => (y === s.fact ? s.suggestion : y)))}>Use</button></> : <span className="text-stone-500">{s.fact} (no change suggested)</span>}</li>)}
            <li className="text-xs text-stone-500">Suggestions only reuse your own words. Save, then approve.</li>
          </ul>
        )}
        {v.points.length > 0 && !approved && <form action={approve} className="mt-2 flex items-center gap-2"><Button variant="secondary" disabled={approving}>These are true: approve them</Button><Msg r={appr} /></form>}
      </section>

      <form action={setStyle} className="space-y-2">
        <h3 className="font-medium">Letter style</h3>
        {([['experiment', 'Test both', 'Half of letters are plain and half are value-framed, chosen at random. I compare move-outs after 90 days.'], ['plain', 'Plain', 'Just the facts of the change.'], ['value', 'Value-framed', 'Adds your value points, and the new-customer price when it is higher.']] as const).map(([m, l, d]) => (
          <label key={m} className="flex gap-2"><input type="radio" name="mode" value={m} defaultChecked={v.mode === m} disabled={m === 'value' && !approved} /><span><span className="font-medium">{l}</span> <span className="text-stone-600">{d}</span></span></label>
        ))}
        {!approved && <p className="text-xs text-stone-500">Until value points are approved, every letter is plain and nothing is being tested.</p>}
        <label className="flex items-center gap-2"><input type="checkbox" name="market_line" defaultChecked={v.marketLine} />In value-framed letters, say what new customers pay when it is more than the tenant&apos;s new rent</label>
        <div className="flex items-center gap-2"><Button disabled={styling}>Save</Button><Msg r={sty} /></div>
      </form>

      {v.template && (
        <form action={saveTpl} className="space-y-2">
          <h3 className="font-medium">Letter wording ({v.template.jurisdiction})</h3>
          <p className="text-stone-600">The rents, the date the new rent starts, and your contact details are always included and can&apos;t be removed.</p>
          <input type="hidden" name="jurisdiction" value={v.template.jurisdiction} />
          <Field label="Subject" name="subject" defaultValue={v.template.subject} required maxLength={150} />
          <label className="flex flex-col gap-1"><span className="font-medium">Greeting</span><textarea name="greeting" defaultValue={v.template.greeting} rows={2} maxLength={1000} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
          <label className="flex flex-col gap-1"><span className="font-medium">Wording your jurisdiction requires (from your adviser)</span><textarea name="requiredWording" defaultValue={v.template.requiredWording} rows={3} maxLength={4000} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
          <label className="flex flex-col gap-1"><span className="font-medium">Closing</span><textarea name="closing" defaultValue={v.template.closing} rows={2} maxLength={1000} className="rounded-lg border border-stone-300 px-3 py-2" /></label>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="secondary" onClick={async e => { const r = await previewAction(new FormData(e.currentTarget.form!)); setPreview(r === null ? 'none' : 'error' in r ? r.error : r); }}>Preview with a real increase</Button>
            <Button disabled={savingTpl}>Save wording</Button><Msg r={tpl} />
          </div>
          {preview === 'none' && <p className="text-stone-600">A preview appears once there&apos;s a plan.</p>}
          {typeof preview === 'string' && preview !== 'none' && <p className="text-red-700">{preview}</p>}
          {preview && typeof preview === 'object' && (
            <div className="grid gap-3 sm:grid-cols-2">
              {(['plain', 'value'] as const).map(k => <div key={k}><p className="text-xs font-medium text-stone-500">{k === 'plain' ? 'Plain' : 'Value-framed'} · {preview.unit}</p><pre className="mt-1 rounded-lg bg-stone-50 p-3 font-sans text-xs whitespace-pre-wrap">{preview[k]}</pre></div>)}
            </div>
          )}
        </form>
      )}
    </div>
  );
}
