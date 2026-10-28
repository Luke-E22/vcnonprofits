/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { THEME_STORAGE_KEY } from '@/components/site/theme';
import { site } from '@/config/site';

// next/font/local is a build-time transform, so the test stands in for the two font objects.
vi.mock('./fonts', () => ({
  newsreader: { variable: 'font-newsreader-variable' },
  publicSans: { variable: 'font-public-sans-variable' },
}));

import GlobalError from './global-error';

// GlobalError renders html and body, so the click tests render it into the test document itself.
// They live in their own file: once another root has rendered into a div in this document, React
// no longer adds its event listeners to a later root on the document.

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);
afterEach(() => {
  vi.restoreAllMocks();
  document.documentElement.removeAttribute('data-theme');
});

describe('GlobalError', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it('renders its own document with the fonts, a title and the error copy', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const html = renderToStaticMarkup(<GlobalError error={new Error('boom')} reset={() => {}} />);
    const doc = new DOMParser().parseFromString(`<!doctype html>${html}`, 'text/html');

    // A parsed document has no window, so jest-dom matchers do not apply; read it directly.
    const root = doc.documentElement;
    expect(root.getAttribute('lang')).toBe('en');
    expect(root.className).toBe('font-newsreader-variable font-public-sans-variable');
    expect(doc.title).toBe(`Something went wrong | ${site.name}`);
    expect(doc.querySelector('main#main h1')?.textContent).toBe(
      'Something went wrong on our side.',
    );
    // Return home is a plain anchor, a full page load, since the router may be what failed.
    const home = Array.from(doc.querySelectorAll('a')).find((a) => a.textContent === 'Return home');
    expect(home?.getAttribute('href')).toBe('/');
    expect(home?.className).toBe('vcn-btn vcn-btn-quiet');
    expect(doc.querySelector('button')?.textContent).toBe('Try again');
  });

  it('imports the global styles and nothing from the server-only site barrel', () => {
    const source = readFileSync(path.resolve(__dirname, 'global-error.tsx'), 'utf8');
    expect(source).toMatch(/^'use client';/);
    expect(source).toContain("import './globals.css';");
    expect(source).not.toMatch(/from '@\/components\/site'/);
  });

  it('retries, logs the error and applies a stored theme', () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');

    const failure = new Error('layout failed');
    const reset = vi.fn();
    const retry = vi.fn();
    render(<GlobalError error={failure} reset={reset} retry={retry} />, { container: document });
    expect(logged).toHaveBeenCalledWith(failure);
    expect(document.documentElement).toHaveAttribute('data-theme', 'dark');
    expect(document.title).toBe(`Something went wrong | ${site.name}`);

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(reset).not.toHaveBeenCalled();
  });

  it('calls reset when Next passes no retry and follows the system with nothing stored', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const reset = vi.fn();
    render(<GlobalError error={new Error('layout failed')} reset={reset} />, {
      container: document,
    });
    expect(document.documentElement).not.toHaveAttribute('data-theme');

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(reset).toHaveBeenCalledTimes(1);
  });
});
