/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import NotFound, { metadata } from './not-found';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('NotFound', () => {
  it('titles the page Page not found, which the layout template ends with the site name', () => {
    expect(metadata.title).toBe('Page not found');
  });

  it('renders the copy in voice without the site barrel', () => {
    render(<NotFound />);
    expect(
      screen.getByRole('heading', { level: 1, name: "We can't find that page." }),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Return home' })).toHaveAttribute('href', '/');
    const source = readFileSync(path.resolve(__dirname, 'not-found.tsx'), 'utf8');
    expect(source).not.toMatch(/from '@\/components\/site'/);
  });
});
