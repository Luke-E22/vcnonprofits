import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { ClaimPanel } from '@/components/claims/ClaimPanel';
import { PageHeader } from '@/components/content';
import { Container, Section } from '@/components/site';
import { hostName } from '@/lib/claims/domain';
import { claimPageState, isHiddenFromClaims } from '@/lib/claims/state';
import { loadClaimViewer } from '@/lib/claims/viewer';
import { data } from '@/lib/data';
import { formatEin } from '@/lib/data/format';

type Params = Promise<{ slug: string }>;

/**
 * The organization by slug, or null. The public read already leaves out a profile an admin hid or
 * merged; the check here keeps the page closed whatever that read returns.
 */
async function claimableOrganization(slug: string) {
  const org = await data.getOrganizationBySlug(slug);
  return org && !isHiddenFromClaims(org) ? org : null;
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { slug } = await params;
  const org = await claimableOrganization(slug);
  return {
    title: org ? `Claim ${org.name}` : 'Claim a profile',
    description: org
      ? `Show that you run ${org.name} to verify and update its profile in the Ventura County Nonprofits Directory.`
      : "Claim your organization's profile in the Ventura County Nonprofits Directory.",
    robots: { index: false, follow: false },
  };
}

export default async function ClaimOrganizationPage({ params }: { params: Params }) {
  const { slug } = await params;
  const org = await claimableOrganization(slug);
  if (!org) notFound();

  const viewer = await loadClaimViewer(org.id);
  const state = claimPageState(org, viewer);
  const website = hostName(org.website);

  return (
    <>
      <PageHeader
        eyebrow="Claim your profile"
        title={org.name}
        lead="Show us you run this organization and the profile is yours to update. Claiming is free."
      />
      <Section className="pt-0 md:pt-0">
        <Container className="flex flex-col gap-space-7">
          <dl className="grid grid-cols-[auto_1fr] gap-x-space-5 gap-y-space-2 t-body-sm">
            <dt className="t-label text-ink-muted">City</dt>
            <dd className="text-ink">{org.city_normalized ?? 'Not listed'}</dd>
            <dt className="t-label text-ink-muted">EIN</dt>
            <dd className="text-ink">
              <span className="t-code">{formatEin(org.ein)}</span>
            </dd>
            <dt className="t-label text-ink-muted">Website</dt>
            <dd className="text-ink">{website ?? 'None on file'}</dd>
          </dl>
          <ClaimPanel
            org={org}
            state={state}
            viewer={
              viewer.kind === 'signed_in' ? { userId: viewer.userId, email: viewer.email } : null
            }
          />
        </Container>
      </Section>
    </>
  );
}
