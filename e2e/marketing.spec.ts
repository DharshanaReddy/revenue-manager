import { expect, test } from '@playwright/test';

test('the pitch page says who built it, that it is not affiliated, leads to the rent check, and stays out of search', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Meet the Revenue Manager');
  await expect(page.getByText('A proposal for Landlord: a 6th AI employee')).toBeVisible();
  await expect(page.getByText('built by Dharshana as a proposal for Landlord')).toBeVisible();
  await expect(page.getByText('Not affiliated with or endorsed by Landlord.')).toBeVisible();
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex, nofollow');
  await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
  await page.getByRole('main').getByRole('link', { name: 'Try the free rent check' }).first().click();
  await expect(page).toHaveURL(/\/rent-check$/);
});

test('the demo plays the Revenue Manager conversation, and the page shows how it fits next to the five existing employees', async ({ page }) => {
  await page.goto('/');
  const chat = page.getByLabel('Example conversation');
  await chat.scrollIntoViewIfNeeded();
  await expect(chat.getByText('Checking rent roll · 3 sites · 612 tenants')).toBeVisible();
  await expect(chat.getByText('Approved ✓')).toBeVisible({ timeout: 30_000 });
  await expect(chat.getByText('Notices scheduled · 38 tenants')).toBeVisible();
  await expect(page.getByText('Example conversation with made-up data')).toBeVisible();
  // Only one employee is offered: no Collections or Sales, which would duplicate Landlord's own.
  await expect(page.getByRole('list', { name: 'AI employees' }).getByRole('button')).toHaveCount(1);
  await expect(page.getByText('Coming soon')).toHaveCount(0);
  const team = page.locator('#team');
  for (const name of ['Sales & Customer Support', 'Debt Collector', 'Google Ads Manager', 'AEO & SEO Marketer', 'Professional Data Analyst']) await expect(team.getByRole('heading', { name })).toBeVisible();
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
