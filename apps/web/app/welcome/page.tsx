import { redirect } from 'next/navigation';
import { viewer } from '@/lib/session.ts';
import { Welcome } from './welcome.tsx';

export const dynamic = 'force-dynamic';

/** First run after sign-up: name the business and first site, then optionally import the kept rent-check rows. */
export default async function WelcomePage() {
  const v = await viewer();
  if (!v) redirect('/sign-in');
  if (!v.twoFactor) redirect('/setup-2fa');
  return <Welcome hasBusiness={v.memberships.length > 0} />;
}
