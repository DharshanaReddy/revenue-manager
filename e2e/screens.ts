/**
 * Screenshots of the main pages, for checking the design and for the README.
 *   npm run screens            against the running dev server (npm run dev), using the local demo sign-in
 * BASE and DEMO_LOGIN_FILE can be set; pictures go to screens/ (git ignores it).
 */
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { totp } from '../apps/web/scripts/totp.ts';

const root = join(import.meta.dirname, '..');
try { process.loadEnvFile(join(root, '.env')); } catch { /* optional */ }
const BASE = process.env.BASE ?? 'http://localhost:3000';
const loginFile = process.env.DEMO_LOGIN_FILE ?? join(root, '.data', 'demo-login.json');
const OUT = join(root, 'screens');
const full = process.argv.includes('--full');
const only = process.argv.slice(2).filter(a => a !== '--full');

const PUBLIC = [['home', '/'], ['rent-check', '/rent-check'], ['sign-in', '/sign-in']] as const;
const APP = [['chat', '/chat'], ['setup', '/setup'], ['approvals', '/inbox'], ['street-rates', '/street-rates'], ['competitors', '/competitors'], ['unit-mix', '/unit-mix'], ['report', '/report'], ['history', '/history'], ['tasks', '/tasks'], ['results', '/results'], ['settings', '/settings']] as const;
const want = (name: string) => !only.length || only.includes(name);
/** Loaded, fonts ready, and a moment for anything that animates in. (Never waits for network idle: the dev server keeps a live-reload connection open.) */
const settle = async (page: import('@playwright/test').Page) => { await page.waitForLoadState('load'); await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(800); };

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  for (const [name, path] of PUBLIC) if (want(name)) { await page.goto(BASE + path); await settle(page); await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full }); }
  if (APP.some(([n]) => want(n))) {
    const l = JSON.parse(readFileSync(loginFile, 'utf8')) as { email: string; password: string; secret: string };
    await page.goto(`${BASE}/sign-in`);
    await page.getByLabel('Email').fill(l.email);
    await page.getByLabel('Password').fill(l.password);
    await page.getByRole('button', { name: 'Continue' }).click();
    await page.getByLabel(/6-digit code/).fill(totp(l.secret));
    await page.getByRole('button', { name: 'Sign in' }).click();
    await page.waitForURL(/\/chat$/, { timeout: 60_000 });
    for (const [name, path] of APP) if (want(name)) { await page.goto(BASE + path); await settle(page); await page.screenshot({ path: join(OUT, `${name}.png`), fullPage: full }); }
  }
  await browser.close();
  console.log(`Saved to ${OUT}`);
}
main().catch(e => { console.error(e); process.exitCode = 1; });
