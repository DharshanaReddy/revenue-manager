import type { Metadata } from 'next';
import { PRODUCT } from '@stowly/config';
import './globals.css';

export const metadata: Metadata = { title: PRODUCT.name, robots: { index: false, follow: false } };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-dvh font-sans">{children}</body>
    </html>
  );
}
