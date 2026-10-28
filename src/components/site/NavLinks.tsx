'use client';

import { usePathname } from 'next/navigation';
import { NavList, type NavListProps } from './NavList';

export type NavLinksProps = Pick<NavListProps, 'onNavigate'>;

/** The primary navigation with aria-current on the page you are on. */
export function NavLinks({ onNavigate }: NavLinksProps = {}) {
  const pathname = usePathname();
  return <NavList current={pathname} onNavigate={onNavigate} />;
}
