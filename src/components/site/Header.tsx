import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { site } from '@/config/site';
import { AccountLink } from './AccountLink';
import { Container } from './Container';
import { MobileNav } from './MobileNav';
import { NavList } from './NavList';

/**
 * The site header: the horizontal lockup linking home, the primary navigation and, at its end, the
 * account links (Sign in, or Dashboard and Sign out once signed in). Under 768px the account link sits beside
 * the Menu button so it stays on the first row when the menu opens.
 */
export function Header() {
  return (
    <header className="border-b border-line bg-surface">
      {/* Decoration only: a thin bar in the brand chart colors (tokens.json gradient-accent). */}
      <div aria-hidden="true" className="vcn-gradient-accent h-1" />
      <Container className="flex flex-wrap items-center justify-between gap-x-space-5 gap-y-space-3 py-space-3">
        {/* min-h-11 makes the home link a 44px target around the 40px lockup. */}
        <Link
          href="/"
          className="mr-auto inline-flex min-h-11 shrink-0 items-center rounded-sm max-md:-order-2"
        >
          {/* The navy lockup sits on sand; in the dark theme the surface is navy, so the reverse
              lockup takes over. Only one is displayed, so only one reaches assistive tech. */}
          <Image
            src="/logos/vcn-lockup-horizontal.svg"
            alt={site.name}
            width={159}
            height={40}
            preload
            className="vcn-light-only h-10 w-auto"
          />
          <Image
            src="/logos/vcn-lockup-horizontal-reverse.svg"
            alt={site.name}
            width={159}
            height={40}
            className="vcn-dark-only h-10 w-auto"
          />
        </Link>
        {/* usePathname suspends while a page with an unknown dynamic param prerenders, so the
            static shell carries a plain list and the current page streams in after. */}
        <Suspense
          fallback={
            <nav aria-label="Primary" className="hidden basis-full md:block md:basis-auto">
              <NavList current={null} />
            </nav>
          }
        >
          <MobileNav />
        </Suspense>
        {/* Reads the session cookie, so it streams in after the rest of the header. */}
        <Suspense fallback={null}>
          <AccountLink />
        </Suspense>
      </Container>
    </header>
  );
}
