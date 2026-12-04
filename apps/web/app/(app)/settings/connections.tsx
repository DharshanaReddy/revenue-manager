'use client';
import { useActionState } from 'react';
import { Badge, Button, Field } from '@/components/ui.tsx';
import { addEndpointAction, endpointAction, rotateInboundAction, type Shown } from './connection-actions.ts';

export interface EndpointView { id: string; name: string; url: string; eventTypes: string[]; delivered: number; pending: number; dead: { id: string; type: string; error: string | null }[] }
const LABEL: Record<string, string> = {
  'revenue.increase_notice_sent': 'Notice sent', 'revenue.tenant_at_risk_after_increase': 'At-risk tenant noticed', 'revenue.increase_applied': 'Increase applied',
  'revenue.increase_reverted': 'Increase undone', 'revenue.weekly_metrics': 'Weekly numbers',
};

function Secret({ r }: { r: Shown }) {
  if (!r) return null;
  return (
    <div role="status" className={`text-sm ${r.ok ? 'text-emerald-800' : 'text-red-700'}`}>
      <p>{r.text}</p>
      {r.secret && <code className="mt-1 block rounded bg-stone-100 px-2 py-1 font-mono text-xs break-all text-stone-900 select-all">{r.secret}</code>}
    </div>
  );
}

/** Owner only: outside systems that receive events, and the secret for systems that send events to us. */
export function Connections({ endpoints, types, inboundUrl, hasInbound }: { endpoints: EndpointView[]; types: string[]; inboundUrl: string; hasInbound: boolean }) {
  const [added, add, adding] = useActionState(addEndpointAction, null);
  const [acted, act, acting] = useActionState(endpointAction, null);
  const [rotated, rotate, rotating] = useActionState(rotateInboundAction, null);
  return (
    <div className="space-y-5 text-sm">
      <div>
        <h3 className="font-medium">Sending events to other systems</h3>
        {endpoints.length === 0 ? <p className="mt-1 text-stone-600">None yet.</p> : (
          <ul className="mt-2 divide-y divide-stone-100">{endpoints.map(e => (
            <li key={e.id} className="space-y-1 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{e.name}</span><span className="text-stone-500">{e.url}</span>
                <Badge tone="green">{e.delivered} delivered</Badge>{e.pending > 0 && <Badge tone="amber">{e.pending} waiting</Badge>}{e.dead.length > 0 && <Badge tone="red">{e.dead.length} failed</Badge>}
                <form action={act} className="ml-auto flex gap-2"><input type="hidden" name="id" value={e.id} />
                  <Button variant="secondary" name="do" value="test" disabled={acting}>Send test event</Button>
                  <Button variant="danger" name="do" value="remove" disabled={acting} onClick={ev => { if (!confirm(`Stop sending events to ${e.name}?`)) ev.preventDefault(); }}>Remove</Button>
                </form>
              </div>
              <p className="text-xs text-stone-500">{e.eventTypes.map(t => LABEL[t] ?? t).join(', ')}</p>
              {e.dead.map(d => (
                <form key={d.id} action={act} className="flex items-center gap-2 text-xs text-red-800"><input type="hidden" name="id" value={d.id} />
                  <span>{LABEL[d.type] ?? d.type} failed ({d.error ?? 'no answer'})</span><Button variant="secondary" name="do" value="retry" disabled={acting}>Retry</Button>
                </form>
              ))}
            </li>
          ))}</ul>
        )}
        <Secret r={acted} />
        <form action={add} className="mt-3 grid gap-3 rounded-lg border border-stone-200 p-3 sm:grid-cols-2">
          <Field label="Name" name="name" required maxLength={60} placeholder="Retention desk" />
          <Field label="Address (https)" name="url" type="url" required placeholder="https://example.com/stowly-events" />
          <fieldset className="sm:col-span-2"><legend className="font-medium">Events</legend>
            <div className="mt-1 flex flex-wrap gap-3">{types.map(t => <label key={t} className="flex items-center gap-1"><input type="checkbox" name="type" value={t} defaultChecked={t === 'revenue.tenant_at_risk_after_increase'} />{LABEL[t] ?? t}</label>)}</div>
          </fieldset>
          <div className="sm:col-span-2"><Button disabled={adding}>Add connection</Button></div>
        </form>
        <Secret r={added} />
      </div>
      <div>
        <h3 className="font-medium">Receiving events from other systems</h3>
        <p className="mt-1 text-stone-600">Other systems can tell me when a tenant falls behind, asks to move out or complains. Send signed events to:</p>
        <code className="mt-1 block rounded bg-stone-100 px-2 py-1 font-mono text-xs break-all">{inboundUrl}</code>
        <form action={rotate} className="mt-2 flex items-center gap-2" onSubmit={e => { if (hasInbound && !confirm('Make a new secret? The old one stops working straight away.')) e.preventDefault(); }}>
          <Button variant="secondary" disabled={rotating}>{hasInbound ? 'Make a new secret' : 'Create a secret'}</Button>
          <span className="text-xs text-stone-500">Formats and signatures are described in docs/events.md.</span>
        </form>
        <Secret r={rotated} />
      </div>
    </div>
  );
}
