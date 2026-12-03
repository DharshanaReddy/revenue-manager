'use client';
import { useActionState, useState } from 'react';
import { Button, ErrorText, Field } from '@/components/ui.tsx';
import { eraseTenantAction, findTenantsAction, type Found } from './privacy-actions.ts';

/** Owner only: answer a tenant's request to see or delete their data. */
export function TenantData() {
  const [found, find, finding] = useActionState<Found, FormData>(findTenantsAction, null);
  const [erased, erase, erasing] = useActionState<{ ok: boolean; text: string } | null, FormData>(eraseTenantAction, null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  return (
    <div className="space-y-3">
      <form action={find} className="flex flex-wrap items-end gap-2">
        <Field label="Find a tenant" name="q" placeholder="Unit number, your tenant ID, or name" required minLength={2} />
        <Button variant="secondary" disabled={finding}>Find</Button>
      </form>
      <ErrorText>{found && 'error' in found ? found.error : null}</ErrorText>
      {found && 'tenants' in found && (found.tenants.length === 0 ? <p className="text-sm text-stone-600">No tenant matches that.</p> : (
        <ul className="divide-y divide-stone-100 text-sm">
          {found.tenants.map(t => (
            <li key={t.id} className="flex flex-wrap items-center gap-3 py-2">
              <span className="mr-auto"><span className="font-medium">{t.name}</span> <span className="text-stone-500">· {t.externalId}{t.units.length ? ` · unit ${t.units.join(', ')}` : ''}</span></span>
              <a href={`/api/tenants/${t.id}/export`} className="rounded-lg border border-stone-300 px-3 py-1.5 hover:bg-stone-50">Download their data</a>
              {t.erased ? <span className="text-stone-500">Erased</span> : confirmFor === t.id ? (
                <form action={erase} className="flex items-end gap-2">
                  <input type="hidden" name="id" value={t.id} />
                  <Field label="Type ERASE to confirm" name="typed" required pattern="ERASE" autoComplete="off" />
                  <Button variant="danger" disabled={erasing}>Erase</Button>
                </form>
              ) : <Button variant="danger" type="button" onClick={() => setConfirmFor(t.id)}>Erase their details</Button>}
            </li>
          ))}
        </ul>
      ))}
      {erased && <p role="status" className={`text-sm ${erased.ok ? 'text-emerald-800' : 'text-red-700'}`}>{erased.text}</p>}
      <p className="text-xs text-stone-500">Erasing removes their name and contact details here, in notice texts and in your chat history. Rents, dates and results stay, under an ID, so your figures still add up. If they&apos;re still in your own system, remove them there too; later uploads keep them erased here.</p>
    </div>
  );
}
