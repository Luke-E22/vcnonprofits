// The Organizations screen, shared by /admin and /admin/organizations (SPEC 5.12): search, filters
// as a GET form, 50 rows a page, a row edit for the flags, and a link to each row's edit page.

import Link from 'next/link';
import { Pagination } from '@/components/content';
import { SelectField, TextField } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { OrganizationQuickEdit } from '@/components/admin/OrganizationQuickEdit';
import { CAUSE_AREAS } from '@/data/cause-areas';
import { formatCount, formatEin } from '@/lib/data/format';
import { getAdminContext } from '@/lib/admin/guard';
import { membershipText } from '@/lib/admin/labels';
import {
  ADMIN_CITY_OPTIONS,
  ADMIN_ORGANIZATIONS_PAGE_SIZE,
  filterQuery,
  hiddenText,
  listOrganizations,
  parseOrganizationFilters,
  type AdminOrganizationRow,
  type SearchParamsRecord,
} from '@/lib/admin/organizations';
import { queryString, totalPages } from '@/lib/admin/rows';
import { quickEditOrganization } from './actions';

const ANY = { value: '', label: 'Any' };

const YES_NO = (yes: string, no: string) => [
  ANY,
  { value: 'yes', label: yes },
  { value: 'no', label: no },
];

const TIER_OPTIONS = [
  ANY,
  { value: 'quarterly', label: 'Member quarterly' },
  { value: 'monthly', label: 'Member monthly' },
  { value: 'weekly', label: 'Member weekly' },
  { value: 'founding', label: 'Founding' },
  { value: 'none', label: 'No membership' },
];

function featuredText(row: AdminOrganizationRow): string {
  if (!row.featured) return row.featured_comped ? 'No (comp set, not yet recomputed)' : 'No';
  if (row.founding_partner) return 'Yes, founding partner';
  if (row.featured_comped) return 'Yes, comped';
  return 'Yes';
}

function tierText(row: AdminOrganizationRow): string {
  return row.tier ? membershipText({ tier: row.tier, status: row.membershipStatus }) : 'None';
}

export async function OrganizationsScreen({
  searchParams,
  basePath,
}: {
  searchParams: SearchParamsRecord;
  basePath: '/admin' | '/admin/organizations';
}) {
  const context = await getAdminContext(basePath);
  const heading = (
    <h2 id="organizations-heading" className="t-heading-1">
      Organizations
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="organizations-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const filters = parseOrganizationFilters(searchParams);
  const { rows, total } = await listOrganizations(context.admin, filters);
  const pages = totalPages(total, ADMIN_ORGANIZATIONS_PAGE_SIZE);
  const query = filterQuery(filters);

  return (
    <section aria-labelledby="organizations-heading" className="flex flex-col gap-space-5">
      {heading}
      <p className="t-body vcn-prose text-ink-muted">
        Every organization in the Directory, hidden ones included. Quick edit changes the flags and
        the admin hide in the row; Edit opens everything else, the comped membership and the merge.
        The IRS status comes from the IRS file and is not edited here.
      </p>

      <form
        method="get"
        action={basePath}
        aria-label="Filter organizations"
        className="flex flex-col gap-space-4"
      >
        <div className="grid gap-space-4 md:grid-cols-2 lg:grid-cols-4">
          <TextField id="q" label="Name or EIN" type="search" defaultValue={filters.q} />
          <SelectField
            id="claimed"
            label="Claimed"
            options={YES_NO('Claimed', 'Unclaimed')}
            defaultValue={filters.claimed}
          />
          <SelectField
            id="verified"
            label="Verified"
            options={YES_NO('Verified', 'Not verified')}
            defaultValue={filters.verified}
          />
          <SelectField
            id="featured"
            label="Featured"
            options={YES_NO('Featured', 'Not featured')}
            defaultValue={filters.featured}
          />
          <SelectField id="tier" label="Tier" options={TIER_OPTIONS} defaultValue={filters.tier} />
          <SelectField
            id="city"
            label="City"
            options={[ANY, ...ADMIN_CITY_OPTIONS.map((city) => ({ value: city, label: city }))]}
            defaultValue={filters.city}
          />
          <SelectField
            id="cause"
            label="Cause area"
            options={[
              ANY,
              ...CAUSE_AREAS.map((cause) => ({ value: cause.key, label: cause.label })),
            ]}
            defaultValue={filters.cause}
          />
        </div>
        <div className="flex flex-wrap gap-space-3">
          <Button type="submit" variant="secondary">
            Apply filters
          </Button>
          <Button variant="quiet" href={basePath}>
            Clear filters
          </Button>
        </div>
      </form>

      <p className="t-body-sm text-ink-muted" aria-live="polite">
        {total === 1 ? '1 organization' : `${formatCount(total)} organizations`}
        {pages > 1 ? `, page ${Math.min(filters.page, pages)} of ${pages}` : ''}
      </p>

      {rows.length === 0 ? (
        <p className="t-body">No organizations match these filters.</p>
      ) : (
        <AdminTable
          caption="Organizations"
          columns={['Name', 'City', 'EIN', 'Verified', 'Featured', 'Tier', 'Claimed by', 'Edit']}
        >
          {rows.map((row) => {
            // A hidden organization's public profile is a 404, so only a public row links to one.
            const hidden = hiddenText(row);
            return (
              <tr key={row.id}>
                <AdminRowHeader>
                  {hidden ? (
                    <>
                      {row.name}
                      <span className="t-caption block text-ink-muted">{hidden}</span>
                    </>
                  ) : (
                    <Link
                      href={`/directory/${row.slug}`}
                      className="text-link underline underline-offset-2"
                    >
                      {row.name}
                    </Link>
                  )}
                </AdminRowHeader>
                <AdminCell>{row.city_normalized ?? 'Unknown'}</AdminCell>
                <AdminCell className="whitespace-nowrap font-mono">{formatEin(row.ein)}</AdminCell>
                <AdminCell>{row.verified ? 'Yes' : 'No'}</AdminCell>
                <AdminCell>{featuredText(row)}</AdminCell>
                <AdminCell>{tierText(row)}</AdminCell>
                <AdminCell className="break-all">{row.claimedByEmail ?? 'Unclaimed'}</AdminCell>
                <AdminCell className="min-w-60">
                  <div className="flex flex-col items-start gap-space-1">
                    <OrganizationQuickEdit
                      action={quickEditOrganization}
                      organization={{
                        id: row.id,
                        name: row.name,
                        donor_match_eligible: row.donor_match_eligible,
                        featured_comped: row.featured_comped,
                        founding_partner: row.founding_partner,
                        admin_hidden: row.admin_hidden,
                        merged: row.merged_into !== null,
                      }}
                    />
                    <Button
                      variant="quiet"
                      href={`/admin/organizations/${row.id}`}
                      aria-label={`Edit ${row.name}`}
                    >
                      Edit
                    </Button>
                  </div>
                </AdminCell>
              </tr>
            );
          })}
        </AdminTable>
      )}

      <Pagination
        page={filters.page}
        totalPages={pages}
        label="Organization pages"
        hrefFor={(page) => `${basePath}${queryString({ ...query, page: page > 1 ? page : null })}`}
      />
    </section>
  );
}
