/**
 * Records a short walkthrough video of the product with made-up demo data, for showing people.
 *   npm run demo:video
 * Starts the same fresh, fictional app the end-to-end tests use (port 3100; stop `npm run dev` first),
 * drives it in Chromium with captions, and saves demo-video/revenue-manager-demo.webm (git ignores that folder).
 * Set E2E_SKIP_BUILD=1 to reuse the last production build.
 */
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { chromium, type Page } from '@playwright/test';
import { totp } from '../apps/web/scripts/totp.ts';

const root = join(import.meta.dirname, '..');
const BASE = 'http://localhost:3100';
const OUT = join(root, 'demo-video');
const SIZE = { width: 1280, height: 720 };
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));

async function waitForServer(): Promise<void> {
  for (let i = 0; i < 600; i++) {
    try { if ((await fetch(`${BASE}/sign-in`)).ok) return; } catch { /* not up yet */ }
    await pause(1000);
  }
  throw new Error('The app did not start within 10 minutes');
}

/** A caption bar at the bottom of the page, so the video explains itself without sound. */
async function caption(page: Page, text: string, ms = 3500): Promise<void> {
  await page.evaluate(t => {
    let el = document.getElementById('demo-caption');
    if (!el) {
      el = document.createElement('div');
      el.id = 'demo-caption';
      el.setAttribute('style', 'position:fixed;left:50%;bottom:28px;transform:translateX(-50%);z-index:99999;pointer-events:none;max-width:80%;padding:14px 22px;border-radius:12px;background:rgba(28,25,23,.92);color:#fff;font:500 20px/1.4 system-ui,sans-serif;text-align:center;box-shadow:0 6px 24px rgba(0,0,0,.25)');
      document.body.appendChild(el);
    }
    el.textContent = t;
  }, text);
  await pause(ms);
}
const scroll = async (page: Page, px: number, ms = 1500) => { await page.mouse.wheel(0, px); await pause(ms); };

async function record(page: Page): Promise<void> {
  // 1. The public site.
  await page.goto(`${BASE}/`);
  await caption(page, 'The Revenue Manager: a 6th AI employee for Landlord, built by Dharshana. All data in this video is made up.', 5000);
  const demo = page.getByLabel('Example conversation');
  await demo.scrollIntoViewIfNeeded();
  await caption(page, 'Landlord’s AI employees cover sales, overdue rent, ads, search and data. This one covers pricing: it finds tenants paying below market and plans fair increases.', 9000);

  // 2. The free rent check: runs in the browser, the file never leaves the computer.
  await page.goto(`${BASE}/rent-check`);
  await caption(page, 'Free rent check: upload a rent roll and see the opportunity. The file never leaves your computer.');
  await page.getByRole('button', { name: 'Try with sample data' }).click();
  await page.getByRole('button', { name: 'Check my rents' }).click();
  await page.getByText('Top opportunities').scrollIntoViewIfNeeded();
  await caption(page, 'Every figure comes from the pricing rules, not from the AI.', 4000);
  await scroll(page, 400, 2500);

  // 3. Sign in (two-step sign-in is required for every account).
  const l = JSON.parse(readFileSync(join(root, '.data', 'e2e-login.json'), 'utf8')) as { email: string; password: string; secret: string };
  await page.goto(`${BASE}/sign-in`);
  await caption(page, 'Signing in to a fictional operator: 3 sites, about 600 units. Two-step sign-in is always on.', 2500);
  await page.getByLabel('Email').fill(l.email);
  await page.getByLabel('Password').fill(l.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/6-digit code/).fill(totp(l.secret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await page.waitForURL(/\/chat$/);

  // 4. Getting started.
  await page.goto(`${BASE}/setup`);
  await caption(page, 'Getting started: sites, notice periods, letter wording and the rent-roll upload. Nothing reaches tenants until this is done.', 4500);
  await scroll(page, 500);

  // 5. Approvals.
  await page.goto(`${BASE}/inbox`);
  await caption(page, 'This week’s plan: each increase within the owner’s limits, with the expected move-outs and the reason.', 4500);
  await page.getByRole('button', { name: 'Why / change' }).first().click();
  await caption(page, 'Every suggestion explains itself. The owner can change or skip any of them.', 4000);
  await page.keyboard.press('Escape');
  await page.getByLabel('Largest increase (%)').fill('5');
  await page.getByRole('button', { name: 'Try it' }).click();
  await caption(page, 'What-if: try a different limit and see the result before saving anything.', 4000);

  // 6. Chat: approve with a confirmation.
  await page.goto(`${BASE}/chat`);
  await caption(page, 'Or just ask in chat. (WhatsApp and email chat are built and wait for a provider to be connected.)', 2500);
  await page.getByLabel(/Message Robin/).fill('what if I cap at 7%');
  await page.getByRole('button', { name: 'Send' }).click();
  await caption(page, 'Questions in plain language. The figures come from fixed pricing rules the owner controls, never from the AI.', 5500);
  await page.getByLabel(/Message Robin/).fill('approve all');
  await page.getByRole('button', { name: 'Send' }).click();
  await page.getByRole('button', { name: 'Confirm' }).waitFor();
  await caption(page, 'Nothing happens without a clear YES from the owner.', 3000);
  await page.getByRole('button', { name: 'Confirm' }).click();
  await page.getByText('Done ✓').waitFor();
  await caption(page, 'Approved. Notices go out only after the notice period the owner confirmed for each site.', 4000);

  // 7. Competitor prices.
  await page.goto(`${BASE}/competitors`);
  await caption(page, 'Competitor prices entered by the team, each with where and when it was seen. Nothing is collected automatically.', 4500);

  // 8. Report and proof.
  await page.goto(`${BASE}/report`);
  await caption(page, 'A weekly report of what was applied and what it earns.', 3500);
  await page.goto(`${BASE}/results`);
  await caption(page, 'Proven lift: after 90 days, a held-back group shows what increases really earned. This new demo has no results yet.', 4500);
  await page.goto(`${BASE}/#team`);
  await caption(page, 'Built to work alongside Landlord’s five AI employees: for example, no rent rise for a tenant the Debt Collector is chasing.', 6000);
  await caption(page, 'Revenue Manager, built by Dharshana. An independent proposal, not affiliated with Landlord.', 5000);
}

async function main(): Promise<void> {
  if (!process.env.E2E_SKIP_BUILD) console.log('Building the app first (a few minutes)...');
  const server = spawn('npx', ['tsx', 'e2e/server.ts'], { cwd: root, env: process.env, stdio: 'inherit', shell: process.platform === 'win32' });
  const stop = () => {
    if (process.platform === 'win32' && server.pid) spawnSync('taskkill', ['/pid', String(server.pid), '/T', '/F'], { stdio: 'ignore' });
    else server.kill();
  };
  try {
    await waitForServer();
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    const browser = await chromium.launch();
    const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: OUT, size: SIZE } });
    const page = await context.newPage();
    try { await record(page); } finally { await context.close(); await browser.close(); }
    const file = readdirSync(OUT).find(f => f.endsWith('.webm'));
    if (!file) throw new Error('No video was written');
    renameSync(join(OUT, file), join(OUT, 'revenue-manager-demo.webm'));
    console.log(`Saved ${join(OUT, 'revenue-manager-demo.webm')}`);
  } finally { stop(); }
}

main().catch(e => { console.error(e); process.exitCode = 1; });
