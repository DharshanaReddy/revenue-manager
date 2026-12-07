import { expect, test } from '@playwright/test';

test('the landing page leads to the free rent check and is indexable', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('with proof it');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'index, follow');
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
  await page.getByRole('link', { name: /Check your rents free: see what/ }).click();
  await expect(page).toHaveURL(/\/rent-check$/);
});

test('the AI employee demo plays the scripted conversation to the end, and coming-soon employees are labeled', async ({ page }) => {
  await page.goto('/');
  const chat = page.getByLabel('Example conversation');
  await chat.scrollIntoViewIfNeeded();
  await expect(chat.getByText('Checking rent roll · 3 sites · 612 tenants')).toBeVisible();
  await expect(chat.getByText('Approved ✓')).toBeVisible({ timeout: 30_000 });
  await expect(chat.getByText('Notices scheduled · 38 tenants')).toBeVisible();
  await expect(page.getByText('Coming soon').first()).toBeVisible();
  await page.getByRole('button', { name: /Sales Assistant/ }).click();
  await expect(chat.getByText(/coming soon/)).toBeVisible();
  // The second employee is active and plays its own script.
  await page.getByRole('button', { name: /Collections Assistant/ }).click();
  await expect(chat.getByText("Who's behind on payments?")).toBeVisible();
  await expect(chat.getByText('Reminders emailed · 5 tenants')).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Example conversation with made-up data')).toBeVisible();
});

test('with reduced motion the finished conversation shows straight away', async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await ctx.newPage();
  await page.goto('/');
  await expect(page.getByLabel('Example conversation').getByText("I'll message you what it actually earned", { exact: false })).toBeVisible({ timeout: 5000 });
  await ctx.close();
});

test('sitemap and robots are served; the app stays out of search', async ({ request }) => {
  expect((await request.get('/sitemap.xml')).status()).toBe(200);
  const robots = await (await request.get('/robots.txt')).text();
  expect(robots).toContain('Disallow: /chat');
  expect(robots).toContain('Sitemap:');
});
