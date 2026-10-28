'use client';

import { useState } from 'react';
import { usePathname } from 'next/navigation';
import { Menu, X } from 'lucide-react';
import { cx } from '../ui/shared';
import { NavLinks } from './NavLinks';

const NAV_ID = 'site-nav';

/**
 * A 44px button that shows the navigation under 768px. The list closes when one of its links
 * navigates, even to the page you are on or to the same path with other search params, and on
 * every other route change, such as Back and Forward.
 */
export function MobileNav() {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [openedOn, setOpenedOn] = useState(pathname);

  // Close the list when the route changes (state adjusted during render, not in an effect).
  if (pathname !== openedOn) {
    setOpenedOn(pathname);
    setOpen(false);
  }

  return (
    <>
      <button
        type="button"
        className="vcn-btn vcn-btn-quiet md:hidden"
        aria-expanded={open}
        aria-controls={NAV_ID}
        onClick={() => setOpen((value) => !value)}
      >
        {open ? (
          <X size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        ) : (
          <Menu size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        )}
        {open ? 'Close' : 'Menu'}
      </button>
      <nav
        id={NAV_ID}
        aria-label="Primary"
        className={cx('basis-full md:basis-auto', open ? 'block' : 'hidden md:block')}
      >
        {/* A link's own navigation closes the list too, since a link to this path with other
            search params, or to this very page, leaves the pathname unchanged. */}
        <NavLinks onNavigate={() => setOpen(false)} />
      </nav>
    </>
  );
}
