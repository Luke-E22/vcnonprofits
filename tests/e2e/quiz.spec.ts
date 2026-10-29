// SPEC 10: the quiz is fully keyboard operable. This walks Donor Match from the first question to
// the results page with the keyboard alone. The first question is the city, a native select: Tab
// to it and type to choose. Every other question is a radio group: Tab into it, Space and the
// arrow keys to choose. Then Tab to Next and Enter to go on.

import { expect, test, type Page } from '@playwright/test';

import { FEATURED_DISCLOSURE } from '@/lib/email/templates/quiz-results';

import { openPage } from './helpers';

/** The most Tab presses any one step may take, so a lost focus fails fast instead of looping. */
const MAX_TABS = 60;

/** Presses Tab until the focused element passes the check, and fails if it never does. */
async function tabUntil(
  page: Page,
  description: string,
  check: (element: Element | null) => boolean,
): Promise<void> {
  for (let presses = 0; presses < MAX_TABS; presses += 1) {
    const active = await page.evaluateHandle(() => document.activeElement);
    const reached = await active.evaluate(check);
    await active.dispose();
    if (reached) return;
    await page.keyboard.press('Tab');
  }
  throw new Error(`Tab never reached ${description} in ${MAX_TABS} presses.`);
}

// Run in the browser, so each check is self-contained.
const isRadio = (element: Element | null) => element?.getAttribute('role') === 'radio';
const isSelect = (element: Element | null) => element?.tagName === 'SELECT';
const isNextButton = (element: Element | null) =>
  element?.tagName === 'BUTTON' &&
  ['Next', 'See your matches'].includes(element.textContent?.trim() ?? '');

test('the quiz can be completed with the keyboard alone', async ({ page }) => {
  await openPage(page, '/match');

  const progress = page.getByText(/^Question \d+ of \d+$/);
  await expect(progress).toHaveText(/^Question 1 of \d+$/);
  const total = Number((await progress.textContent())?.match(/of (\d+)/)?.[1]);
  expect(total, 'every donor sees all twelve questions').toBe(12);

  const focused = page.locator(':focus');
  const next = page.getByRole('button', { name: 'Next', exact: true });

  // Question 1: the city, a native select named by its question.
  const city = page.getByRole('combobox', { name: 'Which city are you in?' });
  await expect(page.getByRole('radiogroup')).toHaveCount(0);
  await expect(city).toHaveValue('');
  await expect(next).toHaveAttribute('aria-disabled', 'true');
  await tabUntil(page, 'the city select', isSelect);
  await expect(city).toBeFocused();
  // Typing a name chooses that option, as it does in any native select.
  await page.keyboard.type('Ventura');
  await expect(city).toHaveValue('ventura');
  await expect(city).toBeFocused();
  await expect(next).not.toHaveAttribute('aria-disabled');
  await tabUntil(page, 'Next on question 1', isNextButton);
  await expect(focused).toHaveText('Next');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toBeFocused();

  for (let position = 2; position <= total; position += 1) {
    await expect(progress).toHaveText(`Question ${position} of ${total}`);
    const group = page.getByRole('radiogroup');
    await expect(group).toBeVisible();

    // One tab stop for the group: the first option while nothing is chosen.
    await tabUntil(page, `the answers to question ${position}`, isRadio);
    const radios = group.getByRole('radio');
    await expect(focused).toHaveAttribute('aria-checked', 'false');
    await expect(radios.first()).toBeFocused();

    // Space chooses the focused option.
    await page.keyboard.press('Space');
    await expect(radios.first()).toHaveAttribute('aria-checked', 'true');

    // An arrow key moves both the choice and the focus. On question 2 the second option is
    // Across the county, so the city chosen above is not scored.
    await page.keyboard.press('ArrowDown');
    await expect(radios.nth(1)).toBeFocused();
    await expect(radios.nth(1)).toHaveAttribute('aria-checked', 'true');
    await expect(radios.first()).toHaveAttribute('aria-checked', 'false');
    await expect(group.locator('[role="radio"][aria-checked="true"]')).toHaveCount(1);

    await tabUntil(page, `Next on question ${position}`, isNextButton);
    const last = position === total;
    await expect(focused).toHaveText(last ? 'See your matches' : 'Next');
    await page.keyboard.press('Enter');

    // Each new question takes focus, so the next Tab enters its answers.
    if (!last) {
      await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toBeFocused();
    }
  }

  await page.waitForURL(/\/match\/results\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Your matches' })).toBeVisible();
  await expect(page.getByText(FEATURED_DISCLOSURE, { exact: true }).first()).toBeVisible();
});
