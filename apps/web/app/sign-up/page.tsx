'use client';
import { useState } from 'react';
import { PRODUCT } from '@stowly/config';
import { Button, ErrorText, Field } from '@/components/ui.tsx';

export default function SignUp() {
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true); setError(null);
    const r = await fetch('/api/auth/sign-up/email', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: f.get('name'), email: f.get('email'), password: f.get('password'), callbackURL: '/sign-in' }) });
    setBusy(false);
    if (r.status === 429) { setError('Too many tries. Wait a few minutes.'); return; }
    // The same message whether or not the address already has an account, so this page can't be used to find out.
    if (r.ok || r.status === 422) { setSent(true); return; }
    const j = await r.json().catch(() => ({})) as { code?: string };
    setError(j.code === 'PASSWORD_TOO_SHORT' ? 'Use at least 12 characters for your password.' : 'That didn’t work. Check the details and try again.');
  }
  if (sent) return (
    <main className="mx-auto mt-16 max-w-sm px-6">
      <h1 className="text-2xl font-semibold">Check your inbox</h1>
      <p className="mt-2 text-stone-600">If this address can be used, we&apos;ve sent a link to confirm it. Then sign in, set up two-step sign-in, and add your business.</p>
      <p className="mt-2 text-xs text-stone-500">Development: no email provider is connected, so the link is in the server log.</p>
      <a href="/sign-in" className="mt-4 inline-block text-teal-700 underline">Go to sign-in</a>
    </main>
  );
  return (
    <main className="mx-auto mt-16 max-w-sm px-6">
      <h1 className="text-2xl font-semibold">Start with {PRODUCT.name}</h1>
      <p className="mt-2 text-stone-600">You start in shadow mode: I make plans and answer questions, and nothing reaches tenants until you say so.</p>
      <form onSubmit={e => void submit(e)} className="mt-6 flex flex-col gap-4">
        <Field label="Your name" name="name" autoComplete="name" required maxLength={100} />
        <Field label="Work email" name="email" type="email" autoComplete="email" required />
        <Field label="Password" name="password" type="password" autoComplete="new-password" required minLength={12} hint="At least 12 characters" />
        <ErrorText>{error}</ErrorText>
        <Button disabled={busy}>Create account</Button>
      </form>
      <p className="mt-4 text-sm text-stone-600">Already have an account? <a href="/sign-in" className="text-teal-700 underline">Sign in</a></p>
    </main>
  );
}
