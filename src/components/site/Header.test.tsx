/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { site } from '@/config/site';

// The account link reads the session on the server; the header test needs only its place.
vi.mock('./AccountLink', () => ({ AccountLink: () => null }));
vi.mock('next/navigation', () => ({ usePathname: () => '/' }));

import { Header } from './Header';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('Header', () => {
  it('makes the lockup home link a 44px target around the 40px lockup', () => {
    render(<Header />);
    const images = screen.getAllByRole('img', { name: site.name });
    expect(images).toHaveLength(2);
    for (const image of images) expect(image).toHaveClass('h-10');

    const home = images[0]?.closest('a');
    expect(home).toHaveAttribute('href', '/');
    expect(images[1]?.closest('a')).toBe(home);
    // min-h-11 is 44px; inline-flex and items-center keep the 40px lockup centered in it.
    expect(home).toHaveClass('inline-flex', 'min-h-11', 'items-center');
  });
});
