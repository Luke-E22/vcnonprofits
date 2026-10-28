import Link from 'next/link';
import { cx } from '@/components/ui/shared';

/** The admin sections, in the order the tabs show them (SPEC 5.12). */
export const ADMIN_TABS = [
  { label: 'Organizations', href: '/admin/organizations' },
  { label: 'Claims', href: '/admin/claims' },
  { label: 'News', href: '/admin/news' },
  { label: 'Policy', href: '/admin/policy' },
  { label: 'Donor Match', href: '/admin/match' },
  { label: 'Sector numbers', href: '/admin/stats' },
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
 * The hover ground of each tab. The tab you are on is pacific text, which holds 4.5:1 only on
 * surface, surface-raised and pacific-soft (tokens.json), so it steps to pacific-soft, the ground
 * behind pacific text; on surface-sunken it fell to 4.47:1 in light. The other tabs are ink, which
 * holds on the quiet surface-sunken step.
 */
export const ADMIN_TAB_HOVER = {
  current: 'hover:bg-pacific-soft',
  other: 'hover:bg-surface-sunken',
} as const;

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
                  't-body-strong inline-flex min-h-11 items-center border-b-2 px-space-3 no-underline transition-colors duration-150 ease-out',
                  active
                    ? `border-pacific text-pacific ${ADMIN_TAB_HOVER.current}`
                    : `border-transparent text-ink ${ADMIN_TAB_HOVER.other}`,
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
