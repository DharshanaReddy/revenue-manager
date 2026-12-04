import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * Signature header: `t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>">`.
 * The timestamp is signed too, so an old delivery can't be replayed after the tolerance window.
 */
export const SIGNATURE_HEADER = 'stowly-signature';
export const TOLERANCE_S = 300;

export function sign(secret: string, body: string, nowMs: number): string {
  const t = Math.floor(nowMs / 1000);
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}
export type Verify = { ok: true } | { ok: false; reason: 'missing' | 'malformed' | 'stale' | 'mismatch' };
export function verify(secret: string, body: string, header: string | null | undefined, nowMs: number, toleranceS = TOLERANCE_S): Verify {
  if (!header) return { ok: false, reason: 'missing' };
  const m = /^t=(\d{1,12}),v1=([0-9a-f]{64})$/.exec(header.trim());
  if (!m) return { ok: false, reason: 'malformed' };
  const t = Number(m[1]);
  if (Math.abs(Math.floor(nowMs / 1000) - t) > toleranceS) return { ok: false, reason: 'stale' };
  const want = createHmac('sha256', secret).update(`${t}.${body}`).digest();
  const got = Buffer.from(m[2]!, 'hex');
  return got.length === want.length && timingSafeEqual(got, want) ? { ok: true } : { ok: false, reason: 'mismatch' };
}

export const newSecret = () => `whsec_${randomBytes(32).toString('base64url')}`;

/** Secrets are needed to sign, so they are stored encrypted (AES-256-GCM) with a key derived from AUTH_SECRET. */
const keyOf = (master: string) => createHash('sha256').update(`stowly-webhook-secrets:${master}`).digest();
export function encrypt(master: string, plain: string): string {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', keyOf(master), iv);
  const enc = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), enc.toString('base64url')].join('.');
}
export function decrypt(master: string, box: string): string {
  const [v, iv, tag, enc] = box.split('.');
  if (v !== 'v1' || !iv || !tag || !enc) throw new Error('Unreadable secret');
  const d = createDecipheriv('aes-256-gcm', keyOf(master), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(enc, 'base64url')), d.final()]).toString('utf8');
}
