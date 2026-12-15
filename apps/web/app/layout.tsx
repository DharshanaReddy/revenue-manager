import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, IBM_Plex_Sans_Condensed } from 'next/font/google';
import { PRODUCT } from '@stowly/config';
import './globals.css';

// Self-hosted at build time; nothing is fetched from Google when the page loads.
const sans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex-sans', display: 'swap' });
const condensed = IBM_Plex_Sans_Condensed({ subsets: ['latin'], weight: ['500', '600', '700'], variable: '--font-plex-condensed', display: 'swap' });
const mono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex-mono', display: 'swap' });

export const metadata: Metadata = {
  metadataBase: new URL(process.env.APP_URL ?? 'http://localhost:3000'),
  title: { default: PRODUCT.name, template: `%s · ${PRODUCT.name}` },
  // Public pages opt in to indexing; everything else (the app, sign-in, links) stays out of search.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${sans.variable} ${condensed.variable} ${mono.variable}`}>
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
