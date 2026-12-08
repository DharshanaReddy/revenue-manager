import { expect, test, type Page, type Request } from '@playwright/test';
import { readFileSync } from 'node:fs';
import writeXlsxFile from 'write-excel-file/node';

const MARK = 'ZQXSECRET';
/** Every request the page makes, so we can prove the file never left the browser. */
function watch(page: Page): Request[] {
  const seen: Request[] = [];
  page.on('request', r => seen.push(r));
  return seen;
}
const leaked = (reqs: Request[], ...needles: string[]) => reqs.filter(r => needles.some(n => r.url().includes(n) || (r.postData() ?? '').includes(n)));

function csv(): string {
  const rows = ['Unit,Tenant Name,Email,Size,Monthly Rent,Street Rate,Move-In Date,Status'];
  for (let i = 0; i < 40; i++) rows.push(`${MARK}-${i},Priya ${MARK},p${i}@${MARK}.test,10×10,"$${95 + (i % 10)}.00",$129.00,03/${String((i % 27) + 1).padStart(2, '0')}/2022,Occupied`);
  for (let i = 0; i < 5; i++) rows.push(`V${i},,,10×10,,$129.00,,Vacant`);
  return rows.join('\r\n');
}

test('a CSV is read and checked without any request carrying its contents', async ({ page }) => {
  const reqs = watch(page);
  await page.goto('/rent-check');
  await page.getByTestId('file').setInputFiles({ name: 'roll.csv', mimeType: 'text/csv', buffer: Buffer.from(csv(), 'utf8') });
  await expect(page.getByText('45 rows.', { exact: false })).toBeVisible();
  await expect(page.getByText(/Ignored as personal details: Tenant Name, Email/)).toBeVisible();
  await page.getByRole('button', { name: 'Check my rents' }).click();
  await expect(page.getByText(/About \$[\d,.]+\/month \(\$[\d,.]+\/year\) you could add within a 10% cap/)).toBeVisible();
  await expect(page.getByText(/40 of 40 tenants pay less than your street rate/)).toBeVisible();
  await expect(page.locator('main')).not.toContainText('Priya');
  expect(leaked(reqs, MARK, 'Priya')).toEqual([]);
});

test('an Excel file with number and date cells works the same way', async ({ page }) => {
  const reqs = watch(page);
  const data = [['Unit', 'Size', 'Rent', 'Street rate', 'Move in', 'Status'], ...Array.from({ length: 20 }, (_, i) => [`X${i}`, '5×10', 60 + i, 75, new Date(Date.UTC(2021, 5, 1)), 'Occupied']), ['X99', '5×10', null, 75, null, 'Vacant']];
  const buffer = await writeXlsxFile(data as never, { dateFormat: 'yyyy-mm-dd' } as never).toBuffer();
  await page.goto('/rent-check');
  await page.getByTestId('file').setInputFiles({ name: 'roll.xlsx', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', buffer });
  await expect(page.getByText('21 rows.', { exact: false })).toBeVisible();
  await page.getByRole('button', { name: 'Check my rents' }).click();
  await expect(page.getByText(/15 of 20 tenants pay less than your street rate/)).toBeVisible();
  expect(leaked(reqs, 'X1', 'X99')).toEqual([]);
});

test('sample data gives a downloadable PDF and an explicit, name-free keep for sign-up', async ({ page }) => {
  await page.goto('/rent-check');
  await page.getByRole('button', { name: 'Try with sample data' }).click();
  await page.getByRole('button', { name: 'Check my rents' }).click();
  await expect(page.getByText('Top opportunities')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download PDF summary' }).click();
  const d = await download;
  expect(d.suggestedFilename()).toBe('rent-check-summary.pdf');
  const head = readFileSync((await d.path())!).subarray(0, 4).toString();
  expect(head).toBe('%PDF');
  expect(await page.evaluate(() => sessionStorage.getItem('stowly.rentCheck.kept'))).toBeNull();
  await page.getByText(/Keep the unit, size, rent and date columns/).click();
  await page.getByRole('button', { name: 'Keep and sign up' }).click();
  await expect(page.getByRole('link', { name: 'Continue to sign up' })).toBeVisible();
  const kept = JSON.parse((await page.evaluate(() => sessionStorage.getItem('stowly.rentCheck.kept')))!) as { rows: Record<string, unknown>[] };
  expect(kept.rows.length).toBe(120);
  expect(Object.keys(kept.rows[0]!).sort()).toEqual(['delinquent', 'lastIncrease', 'moveIn', 'rent', 'street', 'type', 'unit', 'vacant']);
});

test('a broken file gets a clear message', async ({ page }) => {
  await page.goto('/rent-check');
  await page.getByTestId('file').setInputFiles({ name: 'roll.xlsx', mimeType: 'application/octet-stream', buffer: Buffer.from('not a spreadsheet') });
  await expect(page.getByRole('alert').filter({ hasText: /couldn.t be read/ })).toBeVisible();
});
