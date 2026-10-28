/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ErrorPage from '@/app/error';
import { MobileNav } from '@/components/site/MobileNav';
import { isCurrentPath, NavList } from '@/components/site/NavList';
import { SkipLink } from '@/components/site/SkipLink';
import { THEME_INIT_SCRIPT, THEME_STORAGE_KEY } from '@/components/site/theme';
import { ThemeToggle } from '@/components/site/ThemeToggle';

// This file does not mock server-only. The chrome is imported from its own files, as a client
// component would import it, and the tests below show what the site barrel would bring with it.

const route = vi.hoisted(() => ({ pathname: '/' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('isCurrentPath', () => {
  it('matches the item itself and anything beneath it', () => {
    expect(isCurrentPath('/match', '/match')).toBe(true);
    expect(isCurrentPath('/match/results/abc', '/match')).toBe(true);
    expect(isCurrentPath('/matches', '/match')).toBe(false);
    expect(isCurrentPath('/', '/match')).toBe(false);
    expect(isCurrentPath(null, '/match')).toBe(false);
  });
});

describe('NavList', () => {
  it('marks the current item with aria-current and nothing else', () => {
    render(<NavList current="/directory/food-share-of-ventura-county" />);
    expect(screen.getByRole('link', { name: 'Directory' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Donor Match' })).not.toHaveAttribute('aria-current');
    expect(screen.getAllByRole('link')).toHaveLength(5);
  });
});

describe('MobileNav', () => {
  it('opens from a 44px button and closes when the route changes', async () => {
    route.pathname = '/';
    const { rerender } = render(<MobileNav />);
    const toggle = screen.getByRole('button', { name: 'Menu' });
    expect(toggle).toHaveAttribute('aria-expanded', 'false');
    expect(toggle).toHaveAttribute('aria-controls', 'site-nav');
    expect(toggle).toHaveClass('vcn-btn');

    await userEvent.click(toggle);
    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('navigation', { name: 'Primary' })).toHaveClass('block');

    route.pathname = '/directory';
    rerender(<MobileNav />);
    expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
    expect(screen.getByRole('navigation', { name: 'Primary' })).toHaveClass('hidden');
    expect(screen.getByRole('link', { name: 'Directory' })).toHaveAttribute('aria-current', 'page');
  });
});

describe('SkipLink', () => {
  it('is a link to the main landmark', () => {
    render(<SkipLink />);
    expect(screen.getByRole('link', { name: 'Skip to content' })).toHaveAttribute('href', '#main');
  });
});

describe('theme', () => {
  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
  });

  it('the inline script applies a stored choice and ignores anything else', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');

    document.documentElement.removeAttribute('data-theme');
    window.localStorage.setItem(THEME_STORAGE_KEY, 'sepia');
    new Function(THEME_INIT_SCRIPT)();
    expect(document.documentElement).not.toHaveAttribute('data-theme');
  });

  it('the toggle sets data-theme, stores the choice and presses the chosen button', async () => {
    render(<ThemeToggle />);
    expect(screen.getByRole('group', { name: 'Theme' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'System', pressed: true })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'Dark' }));
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
    expect(screen.getByRole('button', { name: 'Dark', pressed: true })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'System', pressed: false })).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'System' }));
    expect(document.documentElement).not.toHaveAttribute('data-theme');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBeNull();
  });

  it('the toggle follows a choice made in another tab', () => {
    render(<ThemeToggle />);
    window.localStorage.setItem(THEME_STORAGE_KEY, 'light');
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }),
      );
    });
    expect(document.documentElement).toHaveAttribute('data-theme', 'light');
    expect(screen.getByRole('button', { name: 'Light', pressed: true })).toBeInTheDocument();

    window.localStorage.clear();
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: null }));
    });
    expect(document.documentElement).not.toHaveAttribute('data-theme');
    expect(screen.getByRole('button', { name: 'System', pressed: true })).toBeInTheDocument();
  });
});

describe('ErrorPage', () => {
  afterEach(() => vi.restoreAllMocks());

  it('renders in a client bundle without the server-only account link', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = new Error('read failed');
    const reset = vi.fn();
    render(<ErrorPage error={failure} reset={reset} />);
    expect(
      screen.getByRole('heading', { level: 1, name: 'Something went wrong on our side.' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute('href', '/');
    expect(logged).toHaveBeenCalledWith(failure);

    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });

  it('retries the segment when Next passes retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reset = vi.fn();
    const retry = vi.fn();
    render(<ErrorPage error={new Error('read failed')} reset={reset} retry={retry} />);
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('does not import the site barrel, which is server only through the account link', async () => {
    await expect(import('@/components/site')).rejects.toThrow(/Client Component/);
    const source = readFileSync(path.resolve(__dirname, '../../app/error.tsx'), 'utf8');
    expect(source).not.toMatch(/from '@\/components\/site'/);
  });
});
