import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';

import tokens from '@/design/tokens.json';

import { ADMIN_TAB_HOVER, ADMIN_TABS, AdminTabList } from './AdminTabList';

type Theme = 'light' | 'dark';

const COLORS = new Map(
  (tokens.color.tokens as Array<{ name: string; value: Record<Theme, string> | string }>)
    .filter((token) => typeof token.value === 'object')
    .map((token) => [token.name, token.value as Record<Theme, string>]),
);

function hex(name: string, theme: Theme): string {
  const value = COLORS.get(name)?.[theme];
  if (!value || !/^#[0-9a-f]{6}$/i.test(value)) throw new Error(`No ${theme} hex for ${name}`);
  return value;
}

/** WCAG 2 relative luminance of a #rrggbb color. */
function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = Number.parseInt(color.slice(start, start + 2), 16) / 255;
    return channel <= 0.03928 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** The token a tab's class list paints for a prefix: text-pacific gives pacific. */
function tokenFor(link: HTMLElement, prefix: string): string {
  const match = Array.from(link.classList)
    .map((name) => new RegExp(`^${prefix}(.+)$`).exec(name)?.[1])
    .find((name) => name !== undefined && COLORS.has(name));
  if (!match) throw new Error(`No ${prefix} token on ${link.textContent}`);
  return match;
}

afterEach(() => cleanup());

describe('AdminTabList hover grounds', () => {
  it('steps the tab you are on to pacific-soft and the others to surface-sunken', () => {
    render(<AdminTabList current="/admin/claims" />);
    const current = screen.getByRole('link', { name: 'Claims' });
    const other = screen.getByRole('link', { name: 'News' });
    expect(current).toHaveAttribute('aria-current', 'page');
    expect(current).toHaveClass('text-pacific', ADMIN_TAB_HOVER.current);
    expect(current).not.toHaveClass('hover:bg-surface-sunken');
    expect(other).toHaveClass('text-ink', ADMIN_TAB_HOVER.other);
    expect(other).not.toHaveClass(ADMIN_TAB_HOVER.current);
  });

  it('keeps every tab label at 4.5:1 or more on its hover ground in both themes', () => {
    render(<AdminTabList current="/admin/match" />);
    const links = screen.getAllByRole('link');
    expect(links).toHaveLength(ADMIN_TABS.length);
    expect(ADMIN_TABS).toHaveLength(8);
    for (const link of links) {
      const text = tokenFor(link, 'text-');
      const ground = tokenFor(link, 'hover:bg-');
      for (const theme of ['light', 'dark'] as const) {
        const ratio = contrast(hex(text, theme), hex(ground, theme));
        expect(
          ratio,
          `${link.textContent} ${text} on ${ground} in ${theme}`,
        ).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
