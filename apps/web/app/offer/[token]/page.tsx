import type { Metadata } from 'next';
import { formatMoney, type Currency } from '@stowly/core';
import { optionText } from '@stowly/workflows';
import { withOffer } from './load.ts';
import { Choose } from './choose.tsx';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: { absolute: 'Your rent options' }, robots: { index: false, follow: false } };

/**
 * A tenant's retention offer (D42). Opening the link changes nothing (email scanners open links too);
 * only choosing an option does, and even then nothing changes until the business confirms in writing.
 * No product branding: the tenant deals with their storage business.
 */
export default async function OfferPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const v = await withOffer(token, async (_c, _id, view) => view);
  const date = (iso: string, locale: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  return (
    <main className="mx-auto mt-16 max-w-lg px-6 pb-16">
      {!v ? (
        <>
          <h1 className="text-2xl font-semibold">This link isn&apos;t valid</h1>
          <p className="mt-2 text-stone-600">Please check you copied the whole link from the email, or contact your storage provider.</p>
        </>
      ) : (() => {
        const money = (n: number) => formatMoney(n, v.currency as Currency, v.locale);
        return (
          <>
            <h1 className="text-2xl font-semibold">Your rent options</h1>
            <p className="mt-2 text-stone-700">{v.unit}, {v.site}. From {date(v.effectiveDate, v.locale)} your rent will be {money(v.newRent)} per month, as in our letter.</p>
            {v.status === 'accepted' || v.status === 'confirmed'
              ? <p role="status" className="mt-6 rounded-lg bg-emerald-50 p-4 text-emerald-900">We&apos;ve received your choice. We&apos;ll be in touch, and nothing changes until we confirm it to you in writing.</p>
              : v.open
                ? <>
                    <p className="mt-2 text-stone-700">If it helps, you can choose one of these instead, by {date(v.closesOn, v.locale)}:</p>
                    <Choose token={token} options={v.options.map(o => ({ kind: o.kind, text: optionText(o, money) }))} />
                    <p className="mt-4 text-sm text-stone-500">If you don&apos;t choose, the new rent in our letter stands.</p>
                  </>
                : <p className="mt-6 text-stone-700">This offer has closed. The new rent in our letter stands; contact us if you have questions.</p>}
          </>
        );
      })()}
    </main>
  );
}
