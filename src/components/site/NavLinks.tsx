'use client';

import { usePathname } from 'next/navigation';
import { NavList } from './NavList';

/** The primary navigation with aria-current on the page you are on. */
export function NavLinks() {
  const pathname = usePathname();
  return <NavList current={pathname} />;
}
