// Page visit counts (SPEC 12: no third-party analytics that set cross-site cookies; Vercel
// Analytics or Plausible). The site is hosted on Netlify, so it uses Plausible, which sets no
// cookies. The script loads only when NEXT_PUBLIC_PLAUSIBLE_DOMAIN names the site, for example
// vcnonprofits.com; with it unset nothing loads and no request leaves the page. Netlify Analytics,
// which counts visits on the server with no script, is the alternative.

import Script from 'next/script';

/** Plausible's hosted script. */
export const PLAUSIBLE_SCRIPT_SRC = 'https://plausible.io/js/script.js';

/** The domain Plausible counts visits under, or null when analytics is off. */
export function plausibleDomain(
  value: string | undefined = process.env.NEXT_PUBLIC_PLAUSIBLE_DOMAIN,
): string | null {
  const domain = value?.trim();
  return domain ? domain : null;
}

export interface PlausibleAnalyticsProps {
  /** Defaults to NEXT_PUBLIC_PLAUSIBLE_DOMAIN, inlined at build time. */
  domain?: string | null;
}

/** Plausible's script, loaded after the page is interactive, or nothing when no domain is set. */
export function PlausibleAnalytics({ domain = plausibleDomain() }: PlausibleAnalyticsProps) {
  if (!domain) return null;
  return <Script src={PLAUSIBLE_SCRIPT_SRC} data-domain={domain} strategy="afterInteractive" />;
}
