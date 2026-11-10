import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { Notice, SubmitButton } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { MembershipCompForm } from '@/components/admin/MembershipCompForm';
import { MergeForm } from '@/components/admin/MergeForm';
import { OrganizationEditForm } from '@/components/admin/OrganizationEditForm';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { formatEin } from '@/lib/data/format';
import { isUuid } from '@/lib/data/shared';
import { getAdminContext } from '@/lib/admin/guard';
import { membershipText } from '@/lib/admin/labels';
import { isStripeManaged } from '@/lib/admin/memberships';
import {
  getOrganizationDetail,
  hiddenText,
  type OrganizationReference,
} from '@/lib/admin/organizations';
import {
  endOrganizationMembership,
  mergeOrganization,
  saveOrganizationMembership,
  updateOrganization,
} from '../actions';

export const metadata: Metadata = {
  title: 'Edit organization',
  description:
    'Edit one organization, comp its Featured placement or membership, or merge it into another.',
};

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-space-1">
      <dt className="t-label text-ink-muted">{label}</dt>
      <dd className="t-body">{children}</dd>
    </div>
  );
}

function featuredReason(
  org: {
    featured: boolean;
    founding_partner: boolean;
    featured_comped: boolean;
  },
  addon: boolean,
): string {
  const reasons = [
    org.founding_partner ? 'founding partner' : null,
    org.featured_comped ? 'admin comp' : null,
    addon ? 'Featured add-on' : null,
  ].filter(Boolean);
  if (org.featured) return reasons.length ? `On: ${reasons.join(', ')}` : 'On';
  return reasons.length ? `Off until the next recompute (${reasons.join(', ')} set)` : 'Off';
}

const IRS_STATUS_TEXT: Record<string, string> = {
  active: 'Active',
  revoked: 'Revoked: hidden from the site',
  unknown: 'Unknown: hidden from the site',
};

/** An organization named on this page, linked to its own admin page, with its EIN. */
function OrganizationLink({ organization }: { organization: OrganizationReference }) {
  return (
    <>
      <Link
        href={`/admin/organizations/${organization.id}`}
        className="text-link underline underline-offset-2"
      >
        {organization.name}
      </Link>{' '}
      <span className="font-mono">({formatEin(organization.ein)})</span>
    </>
  );
}

export default async function AdminOrganizationPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const context = await getAdminContext(`/admin/organizations/${encodeURIComponent(id)}`);
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="organization-heading" className="flex flex-col gap-space-5">
        <h2 id="organization-heading" className="t-heading-1">
          Edit organization
        </h2>
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }
  if (!isUuid(id)) notFound();
  const detail = await getOrganizationDetail(context.admin, id);
  if (!detail) notFound();
  const { organization: org, membership, claimedByEmail, mergedInto, mergedFrom } = detail;
  const hidden = hiddenText(org);
  const merged = org.merged_into !== null;
  const stripeManaged = isStripeManaged(membership);
  // The comped founding tier carries the Featured add-on (compedMembershipValues), so unticking
  // Founding partner leaves the organization Featured until the comp changes tier or ends.
  const featuredThroughFoundingComp =
    membership?.status === 'comped' &&
    membership.tier === 'founding' &&
    membership.featured_addon &&
    !org.founding_partner;

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="organization-heading" className="flex flex-col gap-space-5">
        <div>
          <Button variant="quiet" href="/admin/organizations">
            Back to organizations
          </Button>
        </div>
        <h2 id="organization-heading" className="t-heading-1">
          {org.name}
        </h2>
        <dl className="grid gap-space-4 sm:grid-cols-2 lg:grid-cols-3">
          <Fact label="EIN">
            <span className="font-mono">{formatEin(org.ein)}</span>
          </Fact>
          <Fact label="City">{org.city_normalized ?? 'Unknown'}</Fact>
          <Fact label="IRS status">
            {IRS_STATUS_TEXT[org.irs_status] ?? org.irs_status}
            <span className="t-caption block text-ink-muted">
              From the IRS file. The monthly refresh sets it; it is not edited here.
            </span>
          </Fact>
          <Fact label="Admin hide">
            {mergedInto ? (
              <>
                Merged into <OrganizationLink organization={mergedInto} />
              </>
            ) : merged ? (
              'Merged into another organization'
            ) : org.admin_hidden ? (
              'Hidden by an admin'
            ) : (
              'Not hidden'
            )}
          </Fact>
          <Fact label="Verified">{org.verified ? 'Yes' : 'No'}</Fact>
          <Fact label="Claimed by">{claimedByEmail ?? 'Unclaimed'}</Fact>
          <Fact label="Featured">{featuredReason(org, Boolean(membership?.featured_addon))}</Fact>
          <Fact label="Membership">{membershipText(membership)}</Fact>
          <Fact label="Source">{org.source === 'manual' ? 'Added by hand' : 'IRS file'}</Fact>
          <Fact label="Public profile">
            {hidden ? (
              'Hidden'
            ) : (
              <a href={`/directory/${org.slug}`} className="text-link underline underline-offset-2">
                /directory/{org.slug}
              </a>
            )}
          </Fact>
        </dl>
      </section>

      {mergedFrom.length > 0 ? (
        <section aria-labelledby="merged-from-heading" className="flex flex-col gap-space-4">
          <h3 id="merged-from-heading" className="t-heading-2">
            Merged into this organization
          </h3>
          <p className="t-body-sm text-ink-muted">
            Duplicates merged into {org.name}. Each stays hidden, and what it had moved here.
          </p>
          <ul className="flex flex-col gap-space-2">
            {mergedFrom.map((source) => (
              <li key={source.id} className="t-body">
                <OrganizationLink organization={source} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section aria-labelledby="edit-heading" className="flex flex-col gap-space-5">
        <h3 id="edit-heading" className="t-heading-2">
          Edit
        </h3>
        <OrganizationEditForm
          action={updateOrganization}
          organization={{
            id: org.id,
            name: org.name,
            mission: org.mission,
            description: org.description,
            website: org.website,
            donate_url: org.donate_url,
            cause_areas: org.cause_areas ?? [],
            cities_served: org.cities_served ?? [],
            countywide: org.countywide,
            donor_match_eligible: org.donor_match_eligible,
            featured_comped: org.featured_comped,
            founding_partner: org.founding_partner,
            admin_hidden: org.admin_hidden,
            merged,
          }}
        />
      </section>

      <section aria-labelledby="membership-heading" className="flex flex-col gap-space-5">
        <h3 id="membership-heading" className="t-heading-2">
          Membership
        </h3>
        {stripeManaged ? (
          <p className="t-body vcn-prose">
            {membershipText(membership)}. Stripe bills this membership, so it changes in the Stripe
            Dashboard or the member&apos;s billing portal, not here.
          </p>
        ) : (
          <>
            <p className="t-body vcn-prose text-ink-muted">
              A comped membership lets {org.name} post News without paying. Stripe never bills it.
              {membership
                ? ` Today: ${membershipText(membership)}.`
                : ' It has no membership today.'}
            </p>
            {featuredThroughFoundingComp ? (
              <Notice tone="gold" title="Featured stays on through the founding membership.">
                <p>
                  {org.name} is not a founding partner, but its comped founding membership includes
                  the Featured add-on. To remove Featured, save the comp at another tier or end the
                  comp.
                </p>
              </Notice>
            ) : null}
            <MembershipCompForm
              action={saveOrganizationMembership}
              organizationId={org.id}
              organizationName={org.name}
              tier={
                membership?.status === 'comped'
                  ? membership.tier
                  : org.founding_partner
                    ? 'founding'
                    : 'quarterly'
              }
              submitLabel={
                membership?.status === 'comped' ? 'Save the comped membership' : 'Comp a membership'
              }
            />
            {membership?.status === 'comped' ? (
              <AdminActionForm
                action={endOrganizationMembership}
                aria-label={`End the comped membership of ${org.name}`}
                className="flex flex-col items-start gap-space-3"
              >
                <input type="hidden" name="id" value={org.id} />
                <SubmitButton variant="quiet" pendingLabel="Ending">
                  End the comp
                </SubmitButton>
              </AdminActionForm>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="merge-heading" className="flex flex-col gap-space-5">
        <h3 id="merge-heading" className="t-heading-2">
          Merge into another organization
        </h3>
        {merged ? (
          <p className="t-body vcn-prose">
            {org.name} is already merged
            {mergedInto ? (
              <>
                {' into '}
                <OrganizationLink organization={mergedInto} />
              </>
            ) : null}
            . Untick Hidden from the site above to show it again and clear the merge record.
          </p>
        ) : (
          <>
            <p className="t-body vcn-prose text-ink-muted">
              For duplicates. Everything attached to {org.name} moves to the organization you name,
              and {org.name} is hidden, not deleted.
            </p>
            <MergeForm
              action={mergeOrganization}
              organizationId={org.id}
              organizationName={org.name}
            />
          </>
        )}
      </section>
    </div>
  );
}
