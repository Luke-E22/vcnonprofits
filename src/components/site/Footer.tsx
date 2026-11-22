import Image from 'next/image';
import Link from 'next/link';
import { site, type NavItem } from '@/config/site';
import { Container } from './Container';
import { ThemeToggle } from './ThemeToggle';

const EXPLORE: readonly NavItem[] = [
  { label: 'Donor Match', href: '/match' },
  { label: 'Directory', href: '/directory' },
  { label: 'News', href: '/news' },
  { label: 'Policy Agenda', href: '/about' },
];
const COALITION: readonly NavItem[] = [
  { label: 'Join', href: '/join' },
  { label: 'About', href: '/about' },
];
const LEGAL: readonly NavItem[] = [
  { label: 'Privacy', href: '/privacy' },
  { label: 'Terms', href: '/terms' },
];

function FooterColumn({ heading, links }: { heading: string; links: readonly NavItem[] }) {
  return (
    <div>
      <h2 className="t-label text-on-navy-muted">{heading}</h2>
      <ul className="mt-space-2 flex flex-col">
        {links.map((link) => (
          <li key={`${link.href}-${link.label}`}>
            <Link
              href={link.href}
              className="t-body-sm inline-flex min-h-11 items-center text-on-navy no-underline underline-offset-4 hover:underline"
            >
              {link.label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The navy footer band. It makes no claim about deductibility or lobbying (SPEC 12), shows a
 * contact line only once src/config/site.ts has one, and carries no data source line: source
 * lines name a dataset and date and are generated at seed time (SPEC 5.1, 7.5), never typed here.
 */
export function Footer() {
  return (
    <footer className="vcn-on-navy vcn-gradient-band border-t border-navy-edge text-on-navy">
      <Container className="py-space-8">
        <div className="grid gap-space-7 md:grid-cols-[minmax(0,2fr)_repeat(3,minmax(0,1fr))]">
          <div>
            <Image
              src="/logos/vcn-lockup-horizontal-reverse.svg"
              alt={site.name}
              width={159}
              height={40}
              className="h-10 w-auto"
            />
            <p className="t-body-sm mt-space-4 max-w-xs text-on-navy-muted">{site.tagline}</p>
            {site.contactEmail ? (
              <p className="t-body-sm mt-space-3">
                <a
                  href={`mailto:${site.contactEmail}`}
                  className="text-on-navy underline-offset-4 hover:underline"
                >
                  {site.contactEmail}
                </a>
              </p>
            ) : null}
            {site.mailingAddress ? (
              <p className="t-body-sm mt-space-1 text-on-navy-muted">{site.mailingAddress}</p>
            ) : null}
          </div>
          <FooterColumn heading="Explore" links={EXPLORE} />
          <FooterColumn heading="Coalition" links={COALITION} />
          <FooterColumn heading="Legal" links={LEGAL} />
        </div>
        <div className="mt-space-7 flex flex-wrap items-center justify-between gap-x-space-5 gap-y-space-3 border-t border-on-navy/25 pt-space-5">
          <ThemeToggle />
          <p className="t-body-sm text-on-navy-muted">
            Website by{' '}
            {/* nofollow: this credit is on every page, a sitewide template link. The followed link
                to lukeerickson.com is the founder line on /about. */}
            <a
              href="https://lukeerickson.com/"
              rel="nofollow"
              className="inline-flex min-h-11 items-center text-on-navy underline-offset-4 hover:underline"
            >
              Luke Erickson
            </a>{' '}
            via{' '}
            {/* Followed, with no rel: Luke's copy of November 21, 2026 says never nofollow this one. */}
            <a
              href="https://thewebsitegrant.com"
              className="inline-flex min-h-11 items-center text-on-navy underline-offset-4 hover:underline"
            >
              The Website Grant
            </a>
          </p>
        </div>
      </Container>
    </footer>
  );
}
