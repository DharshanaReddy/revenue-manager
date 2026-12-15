'use client';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { PRODUCT } from '@stowly/config';
import { Mark } from '@/components/mark.tsx';
import { Button, ErrorText, Field } from '@/components/ui.tsx';

async function post(path: string, body: unknown): Promise<{ ok: boolean; data: Record<string, unknown> }> {
  const r = await fetch(`/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: r.ok, data: await r.json().catch(() => ({})) };
}

export default function SignIn() {
  const router = useRouter();
  const [step, setStep] = useState<'password' | 'code'>('password');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(form: FormData) {
    setBusy(true); setError(null);
    try {
      if (step === 'password') {
        const r = await post('/sign-in/email', { email: form.get('email'), password: form.get('password') });
        if (!r.ok) { setError(r.data.code === 'EMAIL_NOT_VERIFIED' ? 'Check your inbox and confirm your email first.' : 'That email and password don’t match.'); return; }
        if (r.data.twoFactorRedirect) { setStep('code'); return; }
        router.push('/chat');
      } else {
        const r = await post('/two-factor/verify-totp', { code: String(form.get('code') ?? '').replace(/\s/g, '') });
        if (!r.ok) { setError('That code didn’t work. Codes change every 30 seconds.'); return; }
        router.push('/chat');
      }
    } finally { setBusy(false); }
  }

  return (
    <main className="mx-auto mt-20 max-w-sm px-6">
      <Mark className="size-9" />
      <h1 className="mt-5 text-2xl font-semibold">Sign in to {PRODUCT.name}</h1>
      <p className="mt-1 text-sm text-stone-500">Password, then the code from your authenticator app.</p>
      {/* onSubmit, not action: React clears a form after an action, which would wipe the email after a typo. */}
      <form onSubmit={e => { e.preventDefault(); void submit(new FormData(e.currentTarget)); }} className="mt-6 flex flex-col gap-4 rounded-lg border border-stone-200 bg-white p-5 shadow-sm">
        {step === 'password' ? (
          <>
            <Field label="Email" name="email" type="email" autoComplete="email" required />
            <Field label="Password" name="password" type="password" autoComplete="current-password" required minLength={12} />
          </>
        ) : (
          <Field label="6-digit code from your authenticator app" name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" required autoFocus />
        )}
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy}>{step === 'password' ? 'Continue' : 'Sign in'}</Button>
      </form>
    </main>
  );
}
