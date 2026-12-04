import type { Metadata } from 'next';
import { PRODUCT } from '@stowly/config';
import { RentCheck } from './rent-check.tsx';

export const metadata: Metadata = { title: 'Free rent check', description: 'See how much rent you could add within sensible limits. Runs in your browser; your file is never uploaded.', robots: { index: true, follow: true } };

/** Public, no sign-up. All parsing and calculation happens in the visitor's browser. */
export default function RentCheckPage() {
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <p className="text-sm font-medium text-teal-700">{PRODUCT.name}</p>
      <h1 className="mt-1 text-3xl font-semibold tracking-tight">How much rent are you leaving on the table?</h1>
      <p className="mt-2 text-stone-600">Upload your rent roll and get an honest estimate in under a minute. <strong className="text-stone-800">Your file never leaves your computer</strong>: it&apos;s read and checked right here in your browser.</p>
      <RentCheck />
    </main>
  );
}
