import { redirect } from 'next/navigation';
import { viewer } from '@/lib/session.ts';
import { Welcome } from './welcome.tsx';

export const dynamic = 'force-dynamic';

/** First run after sign-up: name the business and first site, then optionally import the kept rent-check rows. */
export default async function WelcomePage({ searchParams }: { searchParams: Promise<{ another?: string }> }) {
  const v = await viewer();
  if (!v) redirect('/sign-in');
  if (!v.twoFactor) redirect('/setup-2fa');
  // ?another=1: someone who already has a business adds another one (each is kept fully separate).
  const another = (await searchParams).another === '1' && v.memberships.length > 0;
  return <Welcome hasBusiness={v.memberships.length > 0 && !another} another={another} />;
}
