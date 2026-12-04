import type { Metadata } from 'next';
import { PRODUCT } from '@stowly/config';
import './globals.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'),
  title: { default: PRODUCT.name, template: `%s · ${PRODUCT.name}` },
  // Public pages opt in to indexing; everything else (the app, sign-in, links) stays out of search.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
