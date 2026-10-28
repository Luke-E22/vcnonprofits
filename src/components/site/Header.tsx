import Image from 'next/image';
import Link from 'next/link';
import { Suspense } from 'react';
import { site } from '@/config/site';
import { Container } from './Container';
import { MobileNav } from './MobileNav';
import { NavList } from './NavList';

/** The site header: the horizontal lockup linking home and the primary navigation. */
export function Header() {
  return (
    <header className="border-b border-line bg-surface">
      <Container className="flex flex-wrap items-center justify-between gap-x-space-5 gap-y-space-3 py-space-3">
        <Link href="/" className="inline-flex shrink-0 items-center rounded-sm">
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
      </Container>
    </header>
  );
}
