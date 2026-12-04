import type { MetadataRoute } from 'next';

const base = process.env.APP_URL ?? 'http://localhost:3000';
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    { url: `${base}/`, changeFrequency: 'monthly', priority: 1 },
    { url: `${base}/rent-check`, changeFrequency: 'monthly', priority: 0.9 },
  ];
}
