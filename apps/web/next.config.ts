import type { NextConfig } from 'next';

// The repository's .env is the one place settings live; Next.js only reads its own folder by default.
try { process.loadEnvFile('../../.env'); } catch { /* optional */ }

const dev = process.env.NODE_ENV !== 'production';
/**
 * Only our own scripts, styles and connections. Next.js needs inline scripts for hydration;
 * development also needs eval and a websocket for hot reload.
 */
const csp = [
  "default-src 'self'", `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`, "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:", "font-src 'self'", `connect-src 'self'${dev ? ' ws: wss:' : ''}`, "object-src 'none'",
  "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'",
].join('; ');

const config: NextConfig = {
  serverExternalPackages: ['@electric-sql/pglite', 'pg'],
  // Rent-roll uploads on /setup (each CSV up to 8 MB).
  experimental: { serverActions: { bodySizeLimit: '10mb' } },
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
        { key: 'Content-Security-Policy', value: csp },
        ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
      ],
    }];
  },
};
export default config;
