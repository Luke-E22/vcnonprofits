// SPEC 10: axe on the home, directory, profile, quiz, results and join pages, in light and in dark.
// Serious and critical violations fail; every violation of any impact is printed.

import { expect, test } from '@playwright/test';

import { axeFailures, KEY_PAGES, openPage } from './helpers';

for (const theme of ['light', 'dark'] as const) {
  test.describe(`${theme} theme from the system setting`, () => {
    test.use({ colorScheme: theme });

    for (const key of KEY_PAGES) {
      test(`${key.name} has no serious or critical axe violations`, async ({ page }, testInfo) => {
        await openPage(page, await key.path(page.request));
        const followsTheme = await page.evaluate(
          (wanted) => window.matchMedia(`(prefers-color-scheme: ${wanted})`).matches,
          theme,
        );
        expect(followsTheme, `the page sees prefers-color-scheme: ${theme}`).toBe(true);
        await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);

        expect(await axeFailures(page, `${key.name}, ${theme}`, testInfo)).toEqual([]);
      });
    }
  });
}

test.describe('dark theme chosen in the footer', () => {
  // The system says light, so every dark color here comes from html[data-theme="dark"].
  test.use({ colorScheme: 'light' });

  test('every key page has no serious or critical axe violations', async ({ page }, testInfo) => {
    await openPage(page, '/');
    const footer = page.getByRole('contentinfo');
    await footer.getByRole('button', { name: 'Dark' }).click();
    await expect(footer.getByRole('button', { name: 'Dark' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const failures: string[] = [];
    for (const key of KEY_PAGES) {
      await test.step(key.name, async () => {
        await openPage(page, await key.path(page.request));
        // The stored choice is applied before first paint on every page that follows.
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        failures.push(...(await axeFailures(page, `${key.name}, dark from the toggle`, testInfo)));
      });
    }
    expect(failures).toEqual([]);
  });
});
