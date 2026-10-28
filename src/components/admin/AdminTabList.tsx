import Link from 'next/link';
import { cx } from '@/components/ui/shared';

/** The admin sections, in the order the tabs show them (SPEC 5.12). */
export const ADMIN_TABS = [
  { label: 'Organizations', href: '/admin/organizations' },
  { label: 'Claims', href: '/admin/claims' },
  { label: 'News', href: '/admin/news' },
  { label: 'Policy', href: '/admin/policy' },
  { label: 'Donor Match', href: '/admin/match' },
  { label: 'Exports', href: '/admin/exports' },
  { label: 'Data', href: '/admin/data' },
] as const;

/** The tab a path belongs to. /admin itself is the Organizations screen. */
export function isAdminTabCurrent(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  if (href === '/admin/organizations' && (pathname === '/admin' || pathname === '/admin/')) {
    return true;
  }
  return pathname === href || pathname.startsWith(`${href}/`);
}

export interface AdminTabListProps {
  /** The current pathname, or null when it is not known yet. */
  current: string | null;
}

/**
 * The admin section links as a row of tabs. Plain markup with aria-current on the section you are
 * in, the same pattern as the primary navigation; AdminTabs adds the current path.
 */
export function AdminTabList({ current }: AdminTabListProps) {
  return (
    <nav aria-label="Admin sections" className="border-b border-line">
      <ul className="-mb-px flex flex-wrap gap-x-space-1">
        {ADMIN_TABS.map((tab) => {
          const active = isAdminTabCurrent(current, tab.href);
          return (
            <li key={tab.href}>
              <Link
                href={tab.href}
                aria-current={active ? 'page' : undefined}
                className={cx(
                  't-body-strong inline-flex min-h-11 items-center border-b-2 px-space-3 no-underline transition-colors duration-150 ease-out hover:bg-surface-sunken',
                  active ? 'border-pacific text-pacific' : 'border-transparent text-ink',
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
