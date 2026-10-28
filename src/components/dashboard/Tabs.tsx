'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

import { cx } from '../ui/shared';

/** The five dashboard tabs (SPEC 5.11), each its own page. */
export const DASHBOARD_TABS = [
  { label: 'Profile', href: '/dashboard' },
  { label: 'News', href: '/dashboard/news' },
  { label: 'RSS', href: '/dashboard/rss' },
  { label: 'Membership', href: '/dashboard/membership' },
  { label: 'Agenda', href: '/dashboard/agenda' },
] as const;

/**
 * Whether a tab is the page you are on. Profile is /dashboard itself, so it matches only exactly;
 * the others also match anything beneath them.
 */
export function isCurrentTab(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  const path = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (href === '/dashboard') return path === href;
  return path === href || path.startsWith(`${href}/`);
}

export interface DashboardTabListProps {
  /** The current pathname, or null when it is not known yet. */
  current: string | null;
}

/** The tab bar as plain links, with aria-current on the tab you are on. */
export function DashboardTabList({ current }: DashboardTabListProps) {
  return (
    <nav aria-label="Dashboard" className="border-b border-line">
      <ul className="flex flex-wrap gap-x-space-1">
        {DASHBOARD_TABS.map((tab) => {
          const active = isCurrentTab(current, tab.href);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  't-body-strong -mb-px inline-flex min-h-11 items-center border-b-2 px-space-3 no-underline transition-colors duration-150 ease-out',
                  active
                    ? 'border-pacific text-pacific'
                    : 'border-transparent text-ink hover:border-line-strong hover:text-pacific',
                )}
              >
                {tab.label}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** The dashboard tab bar for the current route. */
export function Tabs() {
  const pathname = usePathname();
  return <DashboardTabList current={pathname} />;
}
