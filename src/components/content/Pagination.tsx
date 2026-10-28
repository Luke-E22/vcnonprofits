import Link from 'next/link';
import { Button } from '@/components/ui';
import { cx, isInternalHref } from '../ui/shared';

/** Page links for a long list. Previous and next disappear at the ends. */
export interface PaginationProps {
  page: number;
  totalPages: number;
  hrefFor: (page: number) => string;
  label?: string;
  className?: string;
}

export type PageItem = number | 'gap';

/** The first and last page, a window around the current one, and at most seven numbers in all. */
export function pageItems(page: number, totalPages: number): PageItem[] {
  if (totalPages <= 7) return Array.from({ length: totalPages }, (_, index) => index + 1);
  if (page <= 4) return [1, 2, 3, 4, 5, 'gap', totalPages];
  if (page >= totalPages - 3) {
    return [1, 'gap', totalPages - 4, totalPages - 3, totalPages - 2, totalPages - 1, totalPages];
  }
  return [1, 'gap', page - 1, page, page + 1, 'gap', totalPages];
}

function PageLink({ page, href, current }: { page: number; href: string; current: boolean }) {
  const props = {
    className: 'vcn-pagination-page',
    'aria-current': current ? ('page' as const) : undefined,
  };
  if (isInternalHref(href)) {
    return (
      <Link {...props} href={href}>
        {page}
      </Link>
    );
  }
  return (
    <a {...props} href={href}>
      {page}
    </a>
  );
}

export function Pagination({
  page,
  totalPages,
  hrefFor,
  label = 'Pages',
  className,
}: PaginationProps) {
  if (totalPages <= 1) return null;
  const current = Math.min(Math.max(Math.trunc(page), 1), totalPages);
  return (
    <nav aria-label={label} className={cx('vcn-pagination', className)}>
      {current > 1 ? (
        <Button variant="quiet" href={hrefFor(current - 1)}>
          Previous
        </Button>
      ) : null}
      <ol className="vcn-pagination-list">
        {pageItems(current, totalPages).map((item, index) =>
          item === 'gap' ? (
            <li key={`gap-${index}`}>
              <span className="vcn-pagination-gap" aria-hidden="true">
                …
              </span>
            </li>
          ) : (
            <li key={item}>
              <PageLink page={item} href={hrefFor(item)} current={item === current} />
            </li>
          ),
        )}
      </ol>
      {current < totalPages ? (
        <Button variant="quiet" href={hrefFor(current + 1)}>
          Next
        </Button>
      ) : null}
    </nav>
  );
}
