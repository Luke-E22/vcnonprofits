import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import type { ReactNode } from 'react';
import { SubmitButton } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { MembershipCompForm } from '@/components/admin/MembershipCompForm';
import { MergeForm } from '@/components/admin/MergeForm';
import { OrganizationEditForm } from '@/components/admin/OrganizationEditForm';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { formatDateLong, formatEin } from '@/lib/data/format';
import { isUuid } from '@/lib/data/shared';
import { getAdminContext } from '@/lib/admin/guard';
import { hideReasonText, type AdminHide } from '@/lib/admin/hides';
import { membershipText } from '@/lib/admin/labels';
import { isStripeManaged } from '@/lib/admin/memberships';
import { getOrganizationDetail } from '@/lib/admin/organizations';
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

function hideText(hide: AdminHide, irsStatus: string): string {
  const when = `${hideReasonText(hide)} on ${formatDateLong(hide.at)}`;
  return irsStatus === 'active'
    ? `${when}. The IRS refresh showed it again; the Data screen hides it again.`
    : when;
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
  const { organization: org, membership, claimedByEmail, hide } = detail;
  const active = org.irs_status === 'active';
  const stripeManaged = isStripeManaged(membership);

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
            {active ? 'Active' : `${org.irs_status}, hidden from the site`}
          </Fact>
          {hide ? <Fact label="Admin hide">{hideText(hide, org.irs_status)}</Fact> : null}
          <Fact label="Verified">{org.verified ? 'Yes' : 'No'}</Fact>
          <Fact label="Claimed by">{claimedByEmail ?? 'Unclaimed'}</Fact>
          <Fact label="Featured">{featuredReason(org, Boolean(membership?.featured_addon))}</Fact>
          <Fact label="Membership">{membershipText(membership)}</Fact>
          <Fact label="Source">{org.source === 'manual' ? 'Added by hand' : 'IRS file'}</Fact>
          <Fact label="Public profile">
            {active ? (
              <a href={`/directory/${org.slug}`} className="text-link underline underline-offset-2">
                /directory/{org.slug}
              </a>
            ) : (
              'None while it is hidden'
            )}
          </Fact>
        </dl>
      </section>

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
            website: org.website,
            donate_url: org.donate_url,
            cause_areas: org.cause_areas ?? [],
            cities_served: org.cities_served ?? [],
            countywide: org.countywide,
            donor_match_eligible: org.donor_match_eligible,
            featured_comped: org.featured_comped,
            founding_partner: org.founding_partner,
            irs_status: org.irs_status,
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
        <p className="t-body vcn-prose text-ink-muted">
          For duplicates. Everything attached to {org.name} moves to the organization you name, and{' '}
          {org.name} is hidden, not deleted.
        </p>
        <MergeForm action={mergeOrganization} organizationId={org.id} organizationName={org.name} />
      </section>
    </div>
  );
}
