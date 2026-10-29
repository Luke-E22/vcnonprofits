// Browser checks for SPEC 10 and SPEC 13 Phase 9: axe on the six key pages in both themes, and the
// Donor Match quiz completed with the keyboard alone. Playwright builds nothing. It starts the
// production server from an existing build, so run pnpm build first (CI does). With no Supabase
// variables the server runs in preview mode on data/fixtures, which is all these tests need.

import { defineConfig, devices } from '@playwright/test';

// A port no other local project here uses (3400 belongs to another app on this Mac). Override it
// with E2E_PORT if it is taken.
const PORT = Number(process.env.E2E_PORT ?? 3417);
const BASE_URL = `http://localhost:${PORT}`;
const CI = Boolean(process.env.CI);

export default defineConfig({
  testDir: './tests/e2e',
  // Every page is server-rendered on one local server; a few workers keep its load reasonable.
  workers: CI ? 2 : 4,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  timeout: 60_000,
  // The HTML report (and its trace viewer) is written in CI only, where the workflow uploads it
  // when a test fails. Locally the list reporter is enough and nothing lands for eslint to read.
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: BASE_URL,
    trace: CI ? 'retain-on-failure' : 'off',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    // Below 768px the header menu and the Directory filters change shape, so axe runs there too.
    { name: 'mobile', use: { ...devices['Pixel 7'] }, testMatch: 'a11y.spec.ts' },
  ],
  webServer: {
    command: `pnpm exec next start --port ${PORT}`,
    url: BASE_URL,
    // Never reuse a server already on the port: it could be another project's, and the tests would
    // pass or fail against the wrong site. A busy port fails the run instead.
    reuseExistingServer: false,
    timeout: 120_000,
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
