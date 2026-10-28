import type { Metadata } from 'next';

import { ActionButton } from '@/components/dashboard/ActionButton';
import { DashboardUnavailable } from '@/components/dashboard/DashboardUnavailable';
import { FeaturedPanel } from '@/components/dashboard/FeaturedPanel';
import { MembershipSummary } from '@/components/dashboard/MembershipSummary';
import { Notice } from '@/components/form';
import { causeLabel } from '@/data/cause-areas';
import { featuredCausesFull } from '@/lib/stripe/featured';
import { getDisplayPrices } from '@/lib/stripe/prices';

import { requestFeaturedCapStore } from '../_lib/featured-cap';
import { loadMemberPage } from '../_lib/member';
import { MEMBERSHIP_COLUMNS, describeMembership, type MembershipRow } from '../_lib/membership';
import { addFeatured, joinFeaturedWaitlist, openBillingPortal } from './actions';

export const metadata: Metadata = {
  title: 'Your membership',
  description:
    'Your Ventura County Nonprofits membership: plan, renewal date, billing and the Featured add-on for Donor Match.',
  robots: { index: false, follow: false },
};

export default async function DashboardMembershipPage() {
  const page = await loadMemberPage('/dashboard/membership');
  if (page.kind !== 'ready') return <DashboardUnavailable reason={page.kind} />;
  const { supabase, orgId, organization, profile } = page;

  const { data, error } = await supabase
    .from('memberships')
    .select(MEMBERSHIP_COLUMNS)
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) {
    return (
      <Notice
        tone="alert"
        title="We could not load your membership. Reload the page in a minute."
      />
    );
  }
  // Founding partner status and an admin comp count as Featured too, so an organization that
  // already holds Featured is never offered a charge for it.
  const view = describeMembership((data ?? null) as MembershipRow | null, new Date(), organization);

  // The price is read from Stripe, never typed here (SPEC 5.7); null shows "Pricing to be
  // confirmed". The cap check decides between the upsell and the waitlist (SPEC 8.1).
  let featuredPrice: string | null = null;
  let capFull: string[] = [];
  if (view.showFeaturedUpsell) {
    const [prices, full] = await Promise.all([
      getDisplayPrices(),
      featuredCausesFull(organization.cause_areas ?? [], requestFeaturedCapStore(supabase)).catch(
        () => [] as string[],
      ),
    ]);
    featuredPrice = prices.featured?.formatted ?? null;
    capFull = full.map(causeLabel);
  }

  return (
    <div className="flex flex-col gap-space-8">
      <MembershipSummary
        view={view}
        billing={
          <ActionButton
            action={openBillingPortal}
            label="Manage billing"
            pendingLabel="Opening"
            variant={view.kind === 'paid' ? 'primary' : 'secondary'}
          />
        }
      />
      {view.showFeaturedUpsell ? (
        <FeaturedPanel
          addAction={addFeatured}
          waitlistAction={joinFeaturedWaitlist}
          price={featuredPrice}
          capFull={capFull}
          defaultEmail={profile.email}
        />
      ) : null}
    </div>
  );
}
