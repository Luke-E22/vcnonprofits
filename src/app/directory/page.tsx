import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { EmptyState, PageHeader, Pagination } from '@/components/content';
import { FilterBar } from '@/components/directory/FilterBar';
import {
  directoryHref,
  hasActiveFilters,
  parseDirectoryParams,
  type DirectoryFilters,
  type SearchParamsRecord,
} from '@/components/directory/params';
import { SearchForm } from '@/components/directory/SearchForm';
import { Container } from '@/components/site';
import { OrgCard } from '@/components/ui';
import { data } from '@/lib/data';
import { orgToCardProps } from '@/lib/data/format';
import { DIRECTORY_PAGE_SIZE } from '@/lib/data/types';

import { bmfCaption, countLine } from './copy';
import { searchDirectory } from './search';

const DESCRIPTION =
  'Every nonprofit in Ventura County, in one place. Search by name, city or EIN and narrow the list by cause area, city, size and verified profiles.';

interface DirectoryPageProps {
  searchParams: Promise<SearchParamsRecord>;
}

export async function generateMetadata({ searchParams }: DirectoryPageProps): Promise<Metadata> {
  const filters = parseDirectoryParams(await searchParams);
  const narrowed = filters.q !== '' || hasActiveFilters(filters);
  return {
    title: filters.q ? `Search: ${filters.q}` : 'Directory',
    description: DESCRIPTION,
    // A search or a filter set is a view of the Directory, not a page of its own.
    robots: narrowed ? { index: false, follow: true } : undefined,
  };
}

// The way out of an empty list. With filters alone the filter bar's Clear filters link is right
// above, so the empty state does not repeat it.
function emptyAction(filters: DirectoryFilters): { label: string; href: string } | undefined {
  if (!filters.q) return undefined;
  const label = hasActiveFilters(filters) ? 'Clear the search and filters' : 'Clear the search';
  return { label, href: directoryHref({}) };
}

export default async function DirectoryPage({ searchParams }: DirectoryPageProps) {
  const filters = parseDirectoryParams(await searchParams);
  const narrowed = filters.q !== '' || hasActiveFilters(filters);

  const [result, stats] = await Promise.all([searchDirectory(data, filters), data.getStats()]);

  // A page past the end, from an old link: go to the last page there is. Supabase counts the rows
  // it returns, so it reports a total of 0 past the end and page 1 is read for the total then.
  if (result.items.length === 0 && filters.page > 1) {
    const total =
      result.total > 0
        ? result.total
        : (await searchDirectory(data, { ...filters, page: 1 })).total;
    const lastPage = Math.max(1, Math.ceil(total / DIRECTORY_PAGE_SIZE));
    if (lastPage < filters.page) redirect(directoryHref({ ...filters, page: lastPage }));
  }

  const totalPages = Math.max(1, Math.ceil(result.total / result.perPage));

  return (
    <>
      <PageHeader
        title="Directory"
        lead="Every nonprofit in the county, in one place. Look up an organization by name, city or EIN, or find your own and claim it."
      />
      <Container className="flex flex-col gap-space-6 pb-space-8 md:pb-space-9">
        <div className="flex flex-col gap-space-5">
          <SearchForm />
          <FilterBar filters={filters} />
        </div>

        <section aria-labelledby="directory-results" className="flex flex-col gap-space-5">
          <h2 id="directory-results" className="sr-only">
            Results
          </h2>
          {result.total > 0 ? (
            <div>
              <p className="t-body-sm text-ink-muted" role="status">
                {countLine(result.total, narrowed)}
              </p>
              <p className="t-caption text-ink-muted">{bmfCaption(stats.asOf)}</p>
            </div>
          ) : null}

          {result.items.length > 0 ? (
            <div className="vcn-org-grid">
              {result.items.map((org) => (
                <OrgCard key={org.id} {...orgToCardProps(org)} />
              ))}
            </div>
          ) : (
            <div role="status">
              <EmptyState
                title="No organizations match"
                body="Try a wider search or a different city."
                action={emptyAction(filters)}
              />
            </div>
          )}

          <Pagination
            page={filters.page}
            totalPages={totalPages}
            hrefFor={(page) => directoryHref({ ...filters, page })}
            label="Directory pages"
          />
        </section>
      </Container>
    </>
  );
}
