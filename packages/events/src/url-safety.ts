import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

/**
 * Owners type webhook URLs, and our servers then call them. To stop that being used to reach our own
 * network (SSRF), only https to public addresses is allowed, checked on save and again before every send.
 */
export function isPrivateAddress(ip: string): boolean {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number) as [number, number];
    return a === 0 || a === 10 || a === 127 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
  }
  const v = ip.toLowerCase();
  if (v.startsWith('::ffff:')) return isPrivateAddress(v.slice(7));
  return v === '::' || v === '::1' || v.startsWith('fc') || v.startsWith('fd') || v.startsWith('fe80') || v.startsWith('ff');
}

export type UrlCheck = { ok: true; url: URL } | { ok: false; reason: string };
export async function checkWebhookUrl(raw: string, resolve: (host: string) => Promise<string[]> = async h => (await lookup(h, { all: true })).map(a => a.address)): Promise<UrlCheck> {
  let url: URL;
  try { url = new URL(raw); } catch { return { ok: false, reason: 'That is not a valid URL.' }; }
  if (url.protocol !== 'https:') return { ok: false, reason: 'Use an https:// address.' };
  if (url.username || url.password) return { ok: false, reason: 'Put credentials in the receiving system, not in the URL.' };
  if (url.port && url.port !== '443') return { ok: false, reason: 'Use the standard https port.' };
  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.internal') || host.endsWith('.local')) return { ok: false, reason: 'That address is not reachable from the internet.' };
  let addrs: string[];
  try { addrs = isIP(host) ? [host] : await resolve(host); } catch { return { ok: false, reason: "That address doesn't resolve." }; }
  if (!addrs.length || addrs.some(isPrivateAddress)) return { ok: false, reason: 'That address is not reachable from the internet.' };
  return { ok: true, url };
}
