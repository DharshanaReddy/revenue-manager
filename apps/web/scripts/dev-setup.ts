/**
 * Local demo: creates a fictional operator and a sign-in for it, with two-step sign-in already on.
 * Uses DATABASE_URL if set, otherwise the local database folder. Stop the dev server first when using the folder.
 *
 *   npm run dev:setup     create the demo (once)
 *   npm run dev:code      print the current 6-digit sign-in code
 */
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { createAuth } from '@stowly/auth';
import { migratePg, openLocalDb, openPg, s } from '@stowly/db';
import { seedDemo } from '@stowly/workflows';

const root = join(import.meta.dirname, '..', '..', '..');
const dataDir = join(root, '.data');
const loginFile = join(dataDir, 'demo-login.json');

export function totp(secret: string, at = Date.now()): string {
  const abc = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const bits = [...secret.replace(/=+$/, '').toUpperCase()].map(c => abc.indexOf(c).toString(2).padStart(5, '0')).join('');
  const key = Buffer.from((bits.match(/.{8}/g) ?? []).map(b => parseInt(b, 2)));
  const ctr = Buffer.alloc(8); ctr.writeBigUInt64BE(BigInt(Math.floor(at / 30_000)));
  const h = createHmac('sha1', key).update(ctr).digest(), off = h[19]! & 15;
  return String((h.readUInt32BE(off) & 0x7fffffff) % 1_000_000).padStart(6, '0');
}

if (process.argv[2] === 'code') {
  if (!existsSync(loginFile)) { console.error('Run npm run dev:setup first.'); process.exit(1); }
  const l = JSON.parse(readFileSync(loginFile, 'utf8')) as { secret: string };
  console.log(totp(l.secret));
  process.exit(0);
}

try { process.loadEnvFile(join(root, '.env')); } catch { /* optional */ }
const secret = process.env.AUTH_SECRET;
if (!secret || secret.length < 32) { console.error('Set AUTH_SECRET (32+ characters) in .env first. See .env.example.'); process.exit(1); }
const url = process.env.DATABASE_URL;
if (url) await migratePg(url);
mkdirSync(dataDir, { recursive: true });
const { db, close } = url ? openPg(url) : await openLocalDb(process.env.LOCAL_DB_DIR ?? join(dataDir, 'pglite'));
const base = process.env.APP_URL ?? 'http://localhost:3000';
const email = 'demo-owner@example.test';

try {
  if ((await db.select().from(s.appUser).where(eq(s.appUser.email, email))).length) {
    console.log(`The demo already exists. Sign in as ${email}; the password is in .data/demo-login.json. Get a code with: npm run dev:code`);
    process.exit(0);
  }
  const auth = createAuth(db, { secret, baseURL: base, sendMail: async () => undefined, rateLimit: false });
  const password = randomBytes(12).toString('base64url');
  const call = async (path: string, body: unknown, cookie = '') => {
    const r = await auth.handler(new Request(`${base}/api/auth${path}`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base, ...(cookie ? { cookie } : {}) }, body: JSON.stringify(body) }));
    if (!r.ok) throw new Error(`${path}: ${r.status} ${await r.text()}`);
    return { r, json: await r.json() as Record<string, unknown> };
  };
  const jar = (r: Response) => r.headers.getSetCookie().map(c => c.split(';')[0]!).filter(c => !c.endsWith('=')).join('; ');
  await call('/sign-up/email', { email, password, name: 'Demo owner' });
  await db.update(s.appUser).set({ emailVerified: true }).where(eq(s.appUser.email, email));
  const signedIn = await call('/sign-in/email', { email, password });
  const cookie = jar(signedIn.r);
  const enabled = await call('/two-factor/enable', { password }, cookie);
  const totpSecret = new URL(String(enabled.json.totpURI)).searchParams.get('secret')!;
  await call('/two-factor/verify-totp', { code: totp(totpSecret) }, cookie);
  const [user] = await db.select().from(s.appUser).where(eq(s.appUser.email, email));
  await seedDemo(db, user!.id, new Date());
  writeFileSync(loginFile, JSON.stringify({ email, password, secret: totpSecret }, null, 2));
  console.log(`Demo ready.\n  Email:    ${email}\n  Password: ${password}\n  Code:     npm run dev:code (or add key ${totpSecret} to an authenticator app)\nSaved in .data/demo-login.json, which is not committed.`);
} finally { await close(); }
