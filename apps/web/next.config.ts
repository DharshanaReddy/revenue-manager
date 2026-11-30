import type { NextConfig } from 'next';

// The repository's .env is the one place settings live; Next.js only reads its own folder by default.
try { process.loadEnvFile('../../.env'); } catch { /* optional */ }

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        // Signed links carry their token in the URL: never send it on to another site.
        { key: 'Referrer-Policy', value: 'no-referrer' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    }];
  },
};
export default config;
