import type { Metadata } from 'next';

import { ClaimResults } from '@/components/claims/ClaimResults';
import { ClaimSearchForm } from '@/components/claims/ClaimSearchForm';
import { EmptyState, PageHeader } from '@/components/content';
import { Container, Section } from '@/components/site';
import { data } from '@/lib/data';

export const metadata: Metadata = {
  title: 'Claim your profile',
  description:
    'Find your organization in the Ventura County Nonprofits Directory and claim its profile. Claiming is free.',
};

/** Results shown per search (SPEC 5.10 index): the pick list, not the Directory. */
const RESULT_LIMIT = 10;
const MIN_QUERY = 2;
const MAX_QUERY = 100;

type SearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export default async function ClaimIndexPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const query = first(params.q).trim().slice(0, MAX_QUERY);
  const searched = query.length >= MIN_QUERY;
  const results = searched ? await data.findOrganizationsByNameOrEin(query, RESULT_LIMIT) : [];

  return (
    <>
      <PageHeader
        title="Claim your profile"
        lead="Find your organization, then show us you run it. Claiming is free, and a verified profile is yours to update."
      />
      <Section className="pt-0 md:pt-0">
        <Container className="flex flex-col gap-space-6">
          {/* Keyed by the query, so Back and Forward show the query the results are for. */}
          <ClaimSearchForm key={query} defaultQuery={query} />
          {query.length > 0 && !searched ? (
            <p className="t-body text-ink-muted">Type at least two letters or digits to search.</p>
          ) : null}
          {searched && results.length === 0 ? (
            <EmptyState
              title="No organizations match"
              body="Try the name as it appears on your IRS determination letter, or search by EIN."
              action={{ label: 'Browse the Directory', href: '/directory' }}
            />
          ) : null}
          {results.length > 0 ? <ClaimResults results={results} /> : null}
        </Container>
      </Section>
    </>
  );
}
