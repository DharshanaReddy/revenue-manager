import type { MetadataRoute } from 'next';

const base = process.env.APP_URL ?? 'http://localhost:3000';
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: '*', allow: ['/', '/rent-check'], disallow: ['/api/', '/l/', '/offer/', '/street-rates', '/competitors', '/unit-mix', '/collections', '/chat', '/inbox', '/report', '/history', '/tasks', '/results', '/settings', '/welcome', '/sign-in', '/sign-up', '/setup', '/setup-2fa', '/no-access'] },
    sitemap: `${base}/sitemap.xml`,
  };
}
