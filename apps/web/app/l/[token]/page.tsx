import { PRODUCT } from '@stowly/config';
import { peekSignedLink } from '@stowly/conversation';
import { app } from '@/lib/server.ts';
import { LinkAct } from './link-act.tsx';

export const dynamic = 'force-dynamic';
const DESCRIBE: Record<string, string> = { 'APPROVE ALL': 'Approve the plan', DETAILS: 'Show the plan', 'NOT NOW': 'Leave the plan for now', YES: 'Confirm', NO: 'Cancel' };

/**
 * Opening a link never changes anything: email scanners open links too. The page shows what the link
 * will do, and only the button (a POST) acts, through the same chat pipeline and the same role checks.
 */
export default async function SignedLink({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { db } = await app();
  const l = await peekSignedLink(db, token, new Date());
  return (
    <main className="mx-auto mt-16 max-w-lg px-6">
      <p className="text-sm font-medium text-teal-700">{PRODUCT.name}</p>
      {!l ? (
        <>
          <h1 className="mt-1 text-2xl font-semibold">This link has expired or was already used</h1>
          <p className="mt-2 text-stone-600">Links in messages work once and only for a while. Reply to the message, or sign in to see the latest.</p>
          <a href="/sign-in" className="mt-4 inline-block text-teal-700 underline">Sign in</a>
        </>
      ) : (
        <>
          <h1 className="mt-1 text-2xl font-semibold">{DESCRIBE[l.payload] ?? 'Continue'}</h1>
          <p className="mt-2 text-stone-600">Nothing has changed yet. I&apos;ll check the latest numbers before anything happens.</p>
          <LinkAct token={token} label={DESCRIBE[l.payload] ?? 'Continue'} />
        </>
      )}
    </main>
  );
}
