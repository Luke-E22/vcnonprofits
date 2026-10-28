import Link from 'next/link';

import { Notice } from '@/components/form';

/** The title the brief fixes for a site with no Supabase project. */
export const NOT_CONFIGURED_TITLE =
  'The dashboard needs a Supabase project. This preview has none.';

export type DashboardUnavailableReason =
  'not-configured' | 'no-organization' | 'organization-missing';

/** What a tab shows instead of its content when there is no member organization to manage. */
export function DashboardUnavailable({ reason }: { reason: DashboardUnavailableReason }) {
  if (reason === 'not-configured') {
    return (
      <Notice tone="pacific" title={NOT_CONFIGURED_TITLE}>
        <p>
          Members sign in to edit their profile, post to News, connect an RSS feed, manage their
          membership and sign the Policy Agenda. Connect Supabase to try it.
        </p>
      </Notice>
    );
  }
  if (reason === 'no-organization') {
    return (
      <Notice tone="gold" title="Your profile is not attached to an organization.">
        <p>
          Find your organization in the <Link href="/directory">Directory</Link> and claim its
          profile. Once the claim is approved, you manage it here.
        </p>
      </Notice>
    );
  }
  return (
    <Notice tone="alert" title="We could not load your organization.">
      <p>Reload the page in a minute. If it keeps happening, sign out and back in.</p>
    </Notice>
  );
}
