// Site-wide facts. Pages and the chrome read from here instead of repeating strings.

export interface NavItem {
  label: string;
  href: string;
}

export interface SiteConfig {
  name: string;
  shortName: string;
  tagline: string;
  /** Absolute origin, from NEXT_PUBLIC_SITE_URL in production. */
  url: string;
  /** Primary navigation, in the order SPEC.md section 3 lists it. */
  nav: readonly NavItem[];
  /** [CONFIRM] SPEC 14 item 8: Luke supplies the contact email. Null hides the footer contact line. */
  contactEmail: string | null;
  /** [CONFIRM] SPEC 14 item 8: Luke supplies the mailing address. Null hides it everywhere. */
  mailingAddress: string | null;
  /** [CONFIRM] SPEC 14 item 8: Luke supplies the press email. Null hides it everywhere. */
  pressEmail: string | null;
}

/** The origin a laptop or a test runs on when NEXT_PUBLIC_SITE_URL is not set. */
export const LOCAL_SITE_URL = 'http://localhost:3300';

export const SITE_URL_REFUSED_MESSAGE =
  'NEXT_PUBLIC_SITE_URL must be set to the public https origin of the site (for example https://vcnonprofits.com) on the production deployment. Without it every sign-in link, Stripe return address, email link, canonical URL and sitemap entry would point at localhost.';

/** The two variables the site URL decision reads. */
export interface SiteUrlEnv {
  NEXT_PUBLIC_SITE_URL?: string;
  VERCEL_ENV?: string;
}

function isLocalHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host === '::1' ||
    host === '0.0.0.0' ||
    /^127\./.test(host)
  );
}

/**
 * The site origin without a trailing slash. Outside production a missing value falls back to
 * LOCAL_SITE_URL, as on a laptop or a preview deployment. The production deployment
 * (VERCEL_ENV production) refuses to start, and its build fails, when the value is missing, is not
 * an https URL, or names a local host, the way preview mode is refused there
 * (src/lib/data/index.ts), so a deploy without the variable is never live with every link
 * pointing at localhost.
 */
export function resolveSiteUrl(env: SiteUrlEnv): string {
  const raw = env.NEXT_PUBLIC_SITE_URL?.trim().replace(/\/+$/, '') ?? '';
  if (env.VERCEL_ENV !== 'production') return raw || LOCAL_SITE_URL;
  let parsed: URL | null = null;
  try {
    parsed = raw ? new URL(raw) : null;
  } catch {
    parsed = null;
  }
  if (!parsed || parsed.protocol !== 'https:' || isLocalHost(parsed.hostname)) {
    throw new Error(SITE_URL_REFUSED_MESSAGE);
  }
  return raw;
}

export const site: SiteConfig = {
  name: 'Ventura County Nonprofits',
  shortName: 'VCN',
  tagline: 'One voice for every nonprofit in Ventura County.',
  // Each variable is read by name so Next inlines NEXT_PUBLIC_SITE_URL into client bundles. The
  // browser has no VERCEL_ENV, so the production check runs on the server and at build time only.
  url: resolveSiteUrl({
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  }),
  nav: [
    { label: 'Donor Match', href: '/match' },
    { label: 'Directory', href: '/directory' },
    { label: 'News', href: '/news' },
    { label: 'Join', href: '/join' },
    { label: 'About', href: '/about' },
  ],
  contactEmail: null,
  mailingAddress: null,
  pressEmail: null,
};
