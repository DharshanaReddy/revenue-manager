import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { baseURL: 'http://localhost:3100', trace: 'retain-on-failure' },
  webServer: { command: 'npx tsx e2e/server.ts', cwd: '..', url: 'http://localhost:3100/sign-in', timeout: 600_000, reuseExistingServer: false, stdout: 'pipe' },
});
