import type { Metadata } from 'next';

import { DashboardUnavailable } from '@/components/dashboard/DashboardUnavailable';
import { ProfileForm, type FilledFields } from '@/components/dashboard/ProfileForm';
import { Notice } from '@/components/form';
import { Button, Tag } from '@/components/ui';

import { loadMemberPage, type DashboardOrganization } from './_lib/member';
import { LOGOS_BUCKET } from './_lib/schemas';
import { SLIDER_GROUPS, sliderValuesFrom } from './_lib/vector';
import { hiddenProfileReason, profileVisibility } from './_lib/visibility';
import { saveProfile } from './actions';

export const metadata: Metadata = {
  title: 'Your profile',
  description:
    "Edit your organization's Directory profile, logo, cause areas, cities served and what you do for Donor Match.",
  robots: { index: false, follow: false },
};

/**
 * The fields still as the filing import wrote them (SPEC 7.6): any edit clears a field's source.
 * A row from a database without the source columns has none, so the form shows no notes.
 */
function filledFields(org: DashboardOrganization): FilledFields {
  const filled = (value: string | null, source: string | null | undefined) =>
    Boolean(value?.trim() && source?.trim());
  return {
    mission: filled(org.mission, org.mission_source),
    description: filled(org.description, org.description_source),
    website: filled(org.website, org.website_source),
    donate_url: filled(org.donate_url, org.donate_url_source),
  };
}

export default async function DashboardProfilePage() {
  const page = await loadMemberPage('/dashboard');
  if (page.kind !== 'ready') return <DashboardUnavailable reason={page.kind} />;
  const { supabase, organization: org } = page;
  const hiddenReason = hiddenProfileReason(profileVisibility(org));

  const logoUrl = org.logo_path
    ? `${supabase.storage.from(LOGOS_BUCKET).getPublicUrl(org.logo_path).data.publicUrl}?v=${encodeURIComponent(org.updated_at)}`
    : null;

  return (
    <div className="flex flex-col gap-space-8">
      <div className="flex flex-col items-start gap-space-4">
        <div className="flex flex-wrap items-center gap-space-2">
          {org.verified ? (
            <Tag tone="kelp" icon="check">
              Verified
            </Tag>
          ) : (
            <Tag>Not verified</Tag>
          )}
          {org.featured ? <Tag tone="gold">Featured</Tag> : null}
        </div>
        <p className="t-body vcn-prose text-ink">
          This is what the Directory and Donor Match know about {org.name}. Changes show on your
          public profile as soon as you save.
        </p>
        {hiddenReason ? (
          <Notice tone="gold" title="Your profile is hidden from the Directory.">
            <p>
              {hiddenReason} While it is hidden, the Directory, Donor Match and News leave your
              organization out. You can still edit your profile here.
            </p>
          </Notice>
        ) : (
          <Button variant="secondary" href={`/directory/${org.slug}`} icon="arrow">
            View your public profile
          </Button>
        )}
      </div>
      <ProfileForm
        action={saveProfile}
        orgId={org.id}
        orgName={org.name}
        logoUrl={logoUrl}
        sliderGroups={SLIDER_GROUPS}
        filled={filledFields(org)}
        initial={{
          mission: org.mission ?? '',
          description: org.description ?? '',
          website: org.website ?? '',
          phone: org.phone ?? '',
          donate_url: org.donate_url ?? '',
          cause_areas: org.cause_areas ?? [],
          cities_served: org.cities_served ?? [],
          countywide: org.countywide,
          vector: sliderValuesFrom(org.match_vector),
        }}
      />
    </div>
  );
}
