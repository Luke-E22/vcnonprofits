import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';

// The layout's own chrome and fonts are tested elsewhere; here they are stand-ins so the test can
// render the document and look only at what loads beside it.
vi.mock('@/components/site', () => ({
  SkipLink: () => <a href="#main">Skip to content</a>,
  Header: () => <header />,
  Footer: () => <footer />,
}));
vi.mock('./fonts', () => ({
  newsreader: { variable: 'font-newsreader' },
  publicSans: { variable: 'font-public-sans' },
}));
vi.mock('next/script', () => ({
  default: ({ strategy, ...props }: ComponentProps<'script'> & { strategy?: string }) => (
    <script data-strategy={strategy} {...props} />
  ),
}));

import RootLayout from './layout';

afterEach(() => {
  vi.unstubAllEnvs();
});

function renderLayout(): string {
  const props = { children: <p>Page</p> } as Parameters<typeof RootLayout>[0];
  return renderToStaticMarkup(<RootLayout {...props} />);
}

describe('the root layout', () => {
  it('loads Plausible with the configured domain when NEXT_PUBLIC_PLAUSIBLE_DOMAIN is set', () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', 'vcnonprofits.com');
    const html = renderLayout();
    expect(html).toContain('src="https://plausible.io/js/script.js"');
    expect(html).toContain('data-domain="vcnonprofits.com"');
    expect(html).toContain('data-strategy="afterInteractive"');
    expect(html).toContain('<p>Page</p>');
  });

  it('loads no analytics at all when the variable is unset', () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', '');
    const html = renderLayout();
    expect(html).not.toContain('plausible');
    expect(html).not.toContain('data-domain');
    expect(html).toContain('<p>Page</p>');
  });

  it('no longer imports Vercel Analytics', () => {
    const source = readFileSync(path.join(__dirname, 'layout.tsx'), 'utf8');
    expect(source).not.toMatch(/vercel/i);
    expect(source).toContain('<PlausibleAnalytics />');
  });
});
