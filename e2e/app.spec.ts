import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { totp } from '../apps/web/scripts/totp.ts';

const login = () => JSON.parse(readFileSync(join(import.meta.dirname, '..', '.data', 'e2e-login.json'), 'utf8')) as { email: string; password: string; secret: string };

test.describe.configure({ mode: 'serial' });
let page: Page;

test.beforeAll(async ({ browser }) => { page = await browser.newPage(); });
test.afterAll(async () => { await page.close(); });

test('signed-out visitors are sent to sign-in, and pages carry security headers', async () => {
  const r = await page.goto('/chat');
  await expect(page).toHaveURL(/\/sign-in$/);
  const h = (await page.request.get('/sign-in')).headers();
  expect(r).not.toBeNull();
  expect(h['x-frame-options']).toBe('DENY');
  expect(h['referrer-policy']).toBe('no-referrer');
  expect(h['content-security-policy']).toContain("frame-ancestors 'none'");
  expect(h['strict-transport-security']).toContain('max-age=');
  expect((await page.request.get('/api/chat')).status()).toBe(401);
  expect((await page.request.get('/api/metrics')).status()).toBe(404);
});

test('a wrong password is refused; password plus code signs in', async () => {
  const l = login();
  await page.getByLabel('Email').fill(l.email);
  await page.getByLabel('Password').fill('not-the-password-123');
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText('That email and password don’t match.')).toBeVisible();
  await page.getByLabel('Password').fill(l.password);
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel(/6-digit code/).fill(totp(l.secret));
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL(/\/chat$/);
  await expect(page.getByText('Revenue Manager · AI employee · Fernleigh Storage (demo)')).toBeVisible();
});

test('approvals page: an edit above the limit is refused with the maximum', async () => {
  await page.goto('/inbox');
  await expect(page.getByRole('heading', { name: 'Approvals' })).toBeVisible();
  await page.getByRole('button', { name: 'Why / change' }).first().click();
  await page.getByLabel('New rent').fill('9999');
  await page.getByRole('button', { name: 'Set and approve' }).click();
  await expect(page.getByText(/above your limit\. The most allowed is \$[\d,.]+\./)).toBeVisible();
});

test('what-if prices a different limit without saving it', async () => {
  await page.getByLabel('Largest increase (%)').fill('5');
  await page.getByRole('button', { name: 'Try it' }).click();
  await expect(page.getByText(/With a 5% limit/)).toBeVisible();
  await expect(page.getByLabel('Largest increase (%)')).toHaveValue('5');
});

test('chat: approve all needs a YES, then shows real results and locks the card', async () => {
  await page.goto('/chat');
  await page.getByLabel(/Message Robin/).fill('approve all');
  await page.getByRole('button', { name: 'Send' }).click();
  const card = page.getByText(/^Approve \d+ increases \(\+\$[\d,.]+\/month before move-outs\)\?$/);
  await expect(card).toBeVisible();
  await expect(page.getByText('Checking your plan')).toBeVisible();
  await page.getByRole('button', { name: 'Confirm' }).click();
  await expect(page.getByText(/Approved \d+ increases/)).toBeVisible();
  await expect(page.getByText('Done ✓')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Confirm' })).toHaveCount(0);
});

test('history and the weekly report show the approvals', async () => {
  await page.goto('/history');
  await expect(page.getByText('Approved').first()).toBeVisible();
  await page.goto('/report');
  await expect(page.getByRole('heading', { name: 'Weekly report' })).toBeVisible();
  await expect(page.getByText('Scheduled')).toBeVisible();
});

test('new-customer prices, unit mix and offer settings show, and change nothing until switched on', async () => {
  await page.goto('/street-rates');
  await expect(page.getByRole('heading', { name: 'New-customer prices' })).toBeVisible();
  await page.goto('/unit-mix');
  await expect(page.getByRole('heading', { name: 'Unit mix' })).toBeVisible();
  await expect(page.getByText('nothing is ever changed for you')).toBeVisible();
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Retention offers' })).toBeVisible();
  await expect(page.getByLabel('Make retention offers')).not.toBeChecked();
});

test('competitor prices: a price needs a source, and the page says nothing is collected automatically', async () => {
  await page.goto('/competitors');
  await expect(page.getByRole('heading', { name: 'Competitor prices' })).toBeVisible();
  await expect(page.getByText('Nothing is collected automatically')).toBeVisible();
  await page.getByLabel('Your size it compares with').selectOption({ index: 1 });
  await page.getByLabel('Competitor').fill('Example Rival Storage');
  await page.getByLabel('Monthly price').fill('80');
  await page.getByLabel('Where it came from').fill('phone call');
  await page.getByRole('button', { name: 'Save price' }).click();
  await expect(page.getByRole('cell', { name: 'Example Rival Storage' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove this price' }).click();
  await expect(page.getByText('No prices yet')).toBeVisible();
});

test('collections is off until the owner sets days and saves wording', async () => {
  await page.goto('/collections');
  await expect(page.getByRole('heading', { name: 'Collections', exact: true })).toBeVisible();
  await expect(page.getByText('never adds fees, locks a unit')).toBeVisible();
  await expect(page.getByLabel('Suggest payment reminders')).toBeDisabled();
  await expect(page.getByText('not saved yet')).toBeVisible();
  await expect(page.getByText(/waiting for you/)).toHaveCount(0);
});

test('getting started: the checklist shows, and a rent roll with a bad row saves nothing', async () => {
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await expect(page.getByRole('listitem').filter({ hasText: 'Add your sites' }).getByText('done')).toBeVisible();
  const header = 'site_id,lease_id,unit_id,tenant_id,tenant_name,move_in_date,current_rent,billing_day,status,delinquent\n';
  await page.locator('input[name=leases]').setInputFiles({ name: 'leases.csv', mimeType: 'text/csv', buffer: Buffer.from(`${header}X,L1,U1,T1,Test,2026-13-01,abc,1,active,no\n`) });
  await page.getByRole('button', { name: 'Upload' }).click();
  await expect(page.getByText('Nothing was saved. 2 problems:')).toBeVisible();
  await expect(page.getByText('Leases, row 2 (current_rent): "abc" is not a USD amount (use 95 or 95.00)')).toBeVisible();
});

test('a business choice for a business the person does not belong to is ignored', async () => {
  await page.context().addCookies([{ name: 'stowly_org', value: '00000000-0000-4000-8000-000000000000', url: 'http://localhost:3100' }]);
  await page.goto('/setup');
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible();
  await expect(page.getByText('Harrow Lane').first()).toBeVisible(); // still their own demo business
  await expect(page.locator('#org-switch')).toHaveCount(0); // one business: no switcher
});

test('a made-up offer link shows nothing and is kept out of search', async () => {
  await page.goto('/offer/00000000-0000-0000-0000-000000000000.00000000-0000-0000-0000-000000000000.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
  await expect(page.getByRole('heading', { name: "This link isn't valid" })).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
});

test('an unknown or used email link does nothing', async () => {
  await page.goto('/l/abcdefghijklmnopqrstuvwxyz');
  await expect(page.getByRole('heading', { name: /expired or was already used/ })).toBeVisible();
});

test('tenant data: the owner can find and download a tenant’s data', async () => {
  await page.goto('/settings');
  await page.getByLabel('Find a tenant').fill('105');
  await page.getByRole('button', { name: 'Find' }).click();
  const link = page.getByRole('link', { name: 'Download their data' }).first();
  await expect(link).toBeVisible();
  const r = await page.request.get((await link.getAttribute('href'))!);
  expect(r.status()).toBe(200);
  expect(Object.keys(await r.json())).toEqual(expect.arrayContaining(['tenant', 'leases', 'increases', 'notices']));
});

test('sign-out ends access', async () => {
  await page.context().clearCookies();
  await page.goto('/inbox');
  await expect(page).toHaveURL(/\/sign-in$/);
});
