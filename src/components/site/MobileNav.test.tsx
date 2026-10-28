/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MouseEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MobileNav } from './MobileNav';

const route = vi.hoisted(() => ({ pathname: '/news' }));
vi.mock('next/navigation', () => ({ usePathname: () => route.pathname }));

// next/link has no router in jsdom. The stand-in follows its click handling: onClick first, then,
// for an unmodified click that nothing prevented, the browser's navigation is stopped and
// onNavigate runs. A modified click (a new tab or window) never runs onNavigate.
vi.mock('next/link', async () => {
  const { createElement } = await import('react');
  type LinkMockProps = {
    href: string;
    onClick?: (event: MouseEvent<HTMLAnchorElement>) => void;
    onNavigate?: (event: { preventDefault: () => void }) => void;
  } & Record<string, unknown>;
  return {
    default: ({ href, onClick, onNavigate, ...rest }: LinkMockProps) =>
      createElement('a', {
        ...rest,
        href,
        onClick: (event: MouseEvent<HTMLAnchorElement>) => {
          onClick?.(event);
          if (event.defaultPrevented) return;
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onNavigate?.({ preventDefault: () => {} });
        },
      }),
  };
});

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

async function openMenu() {
  await userEvent.click(screen.getByRole('button', { name: 'Menu' }));
  expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true');
  expect(screen.getByRole('navigation', { name: 'Primary' })).toHaveClass('block');
}

function expectClosed() {
  expect(screen.getByRole('button', { name: 'Menu' })).toHaveAttribute('aria-expanded', 'false');
  expect(screen.getByRole('navigation', { name: 'Primary' })).toHaveClass('hidden');
}

describe('MobileNav closing on a link', () => {
  it('closes when a link goes to the page you are on, where the pathname does not change', async () => {
    // For example /news?coalition=1 to /news, or /news to /news: usePathname stays /news.
    route.pathname = '/news';
    render(<MobileNav />);
    await openMenu();

    await userEvent.click(screen.getByRole('link', { name: 'News' }));
    expectClosed();
    expect(screen.getByRole('link', { name: 'News' })).toHaveAttribute('aria-current', 'page');
  });

  it('closes when a link goes to another page, before the route changes', async () => {
    route.pathname = '/directory';
    render(<MobileNav />);
    await openMenu();

    await userEvent.click(screen.getByRole('link', { name: 'About' }));
    expectClosed();
  });

  it('stays open after a modified click that opens the link in a new tab', async () => {
    route.pathname = '/news';
    render(<MobileNav />);
    await openMenu();

    fireEvent.click(screen.getByRole('link', { name: 'Directory' }), { metaKey: true });
    expect(screen.getByRole('button', { name: 'Close' })).toHaveAttribute('aria-expanded', 'true');

    // The menu still toggles shut from its own button.
    await userEvent.click(screen.getByRole('button', { name: 'Close' }));
    expectClosed();
  });
});
