'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button, ErrorText, Field } from '@/components/ui.tsx';

/** Two-step sign-in is required for everyone. This page sets it up after the first password sign-in. */
export default function Setup2fa() {
  const router = useRouter();
  const [setup, setSetup] = useState<{ secret: string; backupCodes: string[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const call = async (path: string, body: unknown) => {
    const r = await fetch(`/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, status: r.status, data: await r.json().catch(() => ({})) as Record<string, unknown> };
  };
  async function start(form: FormData) {
    setBusy(true); setError(null);
    const r = await call('/two-factor/enable', { password: form.get('password') });
    setBusy(false);
    if (r.status === 401) { router.push('/sign-in'); return; }
    if (!r.ok) { setError('That password is not right.'); return; }
    const uri = String(r.data.totpURI);
    setSetup({ secret: new URL(uri).searchParams.get('secret') ?? '', backupCodes: (r.data.backupCodes as string[] | undefined) ?? [] });
  }
  async function verify(form: FormData) {
    setBusy(true); setError(null);
    const r = await call('/two-factor/verify-totp', { code: String(form.get('code') ?? '').replace(/\s/g, '') });
    setBusy(false);
    if (!r.ok) { setError('That code didn’t work. Check your phone’s clock and try the newest code.'); return; }
    router.push('/chat');
  }
  return (
    <main className="mx-auto mt-16 max-w-md px-6">
      <h1 className="text-2xl font-semibold">Set up two-step sign-in</h1>
      <p className="mt-2 text-stone-600">Rent changes are serious, so every account needs a code from an authenticator app as well as a password.</p>
      {!setup ? (
        <form action={start} className="mt-6 flex flex-col gap-4">
          <Field label="Confirm your password" name="password" type="password" autoComplete="current-password" required />
          <ErrorText>{error}</ErrorText>
          <Button disabled={busy}>Continue</Button>
        </form>
      ) : (
        <form action={verify} className="mt-6 flex flex-col gap-4">
          <ol className="list-decimal space-y-2 pl-5 text-sm text-stone-700">
            <li>In your authenticator app, add an account and choose to enter a key.</li>
            <li>Enter this key: <code className="rounded bg-stone-100 px-1.5 py-0.5 font-mono text-stone-900 select-all">{setup.secret.replace(/(.{4})/g, '$1 ').trim()}</code></li>
            <li>Save these backup codes somewhere safe. Each works once if you lose your phone:
              <ul className="mt-1 grid grid-cols-2 gap-1 font-mono text-xs">{setup.backupCodes.map(c => <li key={c}>{c}</li>)}</ul></li>
          </ol>
          <Field label="Then enter the 6-digit code it shows" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required />
          <ErrorText>{error}</ErrorText>
          <Button disabled={busy}>Turn on and continue</Button>
        </form>
      )}
    </main>
  );
}
