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

export const site: SiteConfig = {
  name: 'Ventura County Nonprofits',
  shortName: 'VCN',
  tagline: 'One voice for every nonprofit in Ventura County.',
  url: process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3300',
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
