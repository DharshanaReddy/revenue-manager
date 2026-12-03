import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq } from 'drizzle-orm';
import { openTestDb, s, withOrg, authTables, type RootDb } from '@stowly/db';
import { createAuth, type AuthMail } from '../src/index.ts';

let db: RootDb, close: () => Promise<void>, auth: ReturnType<typeof createAuth>;
const mails: AuthMail[] = [];
const base = 'http://localhost:3000';
const password = 'test-only-password-1';
const email = 'a@example.test';
const jar = (r: Response) => r.headers.getSetCookie().map(c => c.split(';')[0]!).filter(c => !c.endsWith('=')).join('; ');
const post = (path: string, body: unknown, cookie = '') => auth.handler(new Request(`${base}/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }));
const session = async (cookie: string) => (await auth.handler(new Request(`${base}/api/auth/get-session`, { headers: { cookie } }))).json() as Promise<{ user: { id: string } } | null>;

function totp(uri: string): string {
  const b32 = new URL(uri).searchParams.get('secret')!, abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...b32.replace(/=+$/, '')].map(c => abc.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(b => parseInt(b, 2)));
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000)));
  const h = createHmac('sha1', key).update(ctr).digest(), off = h[19]! & 15;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}
beforeAll(async () => {
  ({ db, close } = await openTestDb());
  auth = createAuth(db, { secret: 'test-only-secret-'.repeat(3), baseURL: base, sendMail: async m => { mails.push(m); }, rateLimit: false });
});
afterAll(() => close());

describe('sign-in', () => {
  it('requires a verified email and a long password', async () => {
    expect((await post('/sign-up/email', { email, password: 'short', name: 'A' })).ok).toBe(false);
    expect((await post('/sign-up/email', { email, password, name: 'A' })).status).toBe(200);
    expect((await post('/sign-in/email', { email, password })).status).toBe(403);
    const v = mails.find(m => m.kind === 'verify_email')!;
    await auth.handler(new Request(v.url));
    expect((await post('/sign-in/email', { email, password })).status).toBe(200);
    expect((await post('/sign-in/email', { email, password: 'wrong-password-99' })).status).toBe(401);
  });
  it('stores neither the password nor usable two-factor secrets in plain text', async () => {
    expect((await db.select().from(authTables.authAccount))[0]!.password).not.toContain(password);
  });
  it('2FA cannot be skipped: the password alone gives no session', async () => {
    const cookie = jar(await post('/sign-in/email', { email, password }));
    const r = await (await post('/two-factor/enable', { password }, cookie)).json() as { totpURI: string };
    expect(r.totpURI).toContain('otpauth://');
    const ver = await post('/two-factor/verify-totp', { code: totp(r.totpURI) }, cookie);
    expect(ver.status).toBe(200);
    expect((await db.select().from(s.appUser).where(eq(s.appUser.email, email)))[0]!.twoFactorEnabled).toBe(true);

    const half = await post('/sign-in/email', { email, password });
    expect(await half.json()).toMatchObject({ twoFactorRedirect: true });
    expect(await session(jar(half))).toBeNull();
    expect((await post('/two-factor/verify-totp', { code: '000000' }, jar(half))).ok).toBe(false);
    const full = await post('/two-factor/verify-totp', { code: totp(r.totpURI) }, jar(half));
    expect(full.status).toBe(200);
    expect((await session(jar(full)))?.user.id).toBeTruthy();
    expect((await db.select().from(authTables.authTwoFactor))[0]!.secret).not.toBe(new URL(r.totpURI).searchParams.get('secret'));
  });
  it('magic links, which would skip 2FA, do not exist', async () => expect((await post('/sign-in/magic-link', { email })).status).toBe(404));
  it('a forged session is refused', async () => expect(await session('better-auth.session_token=forged.value')).toBeNull());
  it('the organization role cannot read sign-in data', async () => {
    await db.insert(s.organization).values({ id: 'o', name: 'o', currency: 'GBP', locale: 'en-GB', aiName: 'x' });
    await expect(withOrg(db, 'o', o => o.tx.select().from(authTables.authSession))).rejects.toThrow();
  });
  it('limits guessing: sign-in and code attempts are rate-limited per address', async () => {
    const limited = createAuth(db, { secret: 'test-only-secret-'.repeat(3), baseURL: base, sendMail: async () => undefined });
    const hit = (path: string, body: unknown) => limited.handler(new Request(`${base}/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, 'x-forwarded-for': '203.0.113.9' }, body: JSON.stringify(body) }));
    const codes = [];
    for (let i = 0; i < 7; i++) codes.push((await hit('/two-factor/verify-totp', { code: '000000' })).status);
    expect(codes.slice(0, 5)).not.toContain(429);
    expect(codes.slice(5)).toEqual([429, 429]);
    const signIns = [];
    for (let i = 0; i < 6; i++) signIns.push((await hit('/sign-in/email', { email, password: 'wrong-password-99' })).status);
    expect(signIns.at(-1)).toBe(429);
  });
});
