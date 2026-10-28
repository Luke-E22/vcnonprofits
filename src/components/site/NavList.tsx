import Link from 'next/link';
import { site } from '@/config/site';
import { cx } from '../ui/shared';

export interface NavListProps {
  /** The current pathname, or null when it is not known yet. */
  current: string | null;
}

export function isCurrentPath(pathname: string | null, href: string): boolean {
  if (!pathname) return false;
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** The primary navigation list. Plain markup; NavLinks adds the current page. */
export function NavList({ current }: NavListProps) {
  return (
    <ul className="flex flex-col md:flex-row md:items-center md:gap-space-2">
      {site.nav.map((item) => {
        const active = isCurrentPath(current, item.href);
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              aria-current={active ? 'page' : undefined}
              className={cx(
                't-body-strong inline-flex min-h-11 items-center rounded-sm px-space-2 text-ink no-underline transition-colors duration-150 ease-out hover:text-pacific',
                active && 'text-pacific underline decoration-2 underline-offset-4',
              )}
            >
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
