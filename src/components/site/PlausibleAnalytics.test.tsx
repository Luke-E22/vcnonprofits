import { cleanup, render } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  PLAUSIBLE_SCRIPT_SRC,
  PlausibleAnalytics,
  plausibleDomain,
} from '@/components/site/PlausibleAnalytics';

// next/script injects the tag from an effect and remembers every src it loaded, so a stand-in
// that renders its props as a plain script element keeps each test on its own.
vi.mock('next/script', () => ({
  default: ({ strategy, ...props }: ComponentProps<'script'> & { strategy?: string }) => (
    <script data-testid="next-script" data-strategy={strategy} {...props} />
  ),
}));

afterEach(() => {
  cleanup();
  vi.unstubAllEnvs();
});

describe('plausibleDomain', () => {
  it('is the trimmed domain when one is set', () => {
    expect(plausibleDomain('vcnonprofits.com')).toBe('vcnonprofits.com');
    expect(plausibleDomain('  vcnonprofits.com ')).toBe('vcnonprofits.com');
  });

  it('is null when analytics is off', () => {
    expect(plausibleDomain(undefined)).toBeNull();
    expect(plausibleDomain('')).toBeNull();
    expect(plausibleDomain('   ')).toBeNull();
  });

  it('reads NEXT_PUBLIC_PLAUSIBLE_DOMAIN by default', () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', 'vcnonprofits.com');
    expect(plausibleDomain()).toBe('vcnonprofits.com');
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', '');
    expect(plausibleDomain()).toBeNull();
  });
});

describe('PlausibleAnalytics', () => {
  it("loads Plausible's script after the page is interactive when the domain is set", () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', 'vcnonprofits.com');
    const { getByTestId } = render(<PlausibleAnalytics />);
    const script = getByTestId('next-script');
    expect(script).toHaveAttribute('src', PLAUSIBLE_SCRIPT_SRC);
    expect(script).toHaveAttribute('data-domain', 'vcnonprofits.com');
    expect(script).toHaveAttribute('data-strategy', 'afterInteractive');
    expect(PLAUSIBLE_SCRIPT_SRC).toBe('https://plausible.io/js/script.js');
  });

  it('renders nothing when NEXT_PUBLIC_PLAUSIBLE_DOMAIN is unset or blank', () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', '');
    expect(render(<PlausibleAnalytics />).container).toBeEmptyDOMElement();
    cleanup();
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', '  ');
    expect(render(<PlausibleAnalytics />).container).toBeEmptyDOMElement();
  });

  it('takes a domain prop in place of the variable', () => {
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', '');
    const { getByTestId } = render(<PlausibleAnalytics domain="example.org" />);
    expect(getByTestId('next-script')).toHaveAttribute('data-domain', 'example.org');
    cleanup();
    vi.stubEnv('NEXT_PUBLIC_PLAUSIBLE_DOMAIN', 'vcnonprofits.com');
    expect(render(<PlausibleAnalytics domain={null} />).container).toBeEmptyDOMElement();
  });
});
