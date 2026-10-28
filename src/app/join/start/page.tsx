// /join/start?tier=<tier>: the step between a plan card and Stripe Checkout (SPEC 5.7). Signed out
// (and always in preview mode, which has no sign-in), it explains and links to the magic link
// sign-in with this page as next. Signed in, it asks for the organization and the Featured add-on
// and hands off to startCheckout.

import type { Metadata } from 'next';

import { PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { JoinStartForm } from '@/components/join/JoinStartForm';
import { PlanSummary } from '@/components/join/PlanSummary';
import { PRICING_TO_BE_CONFIRMED } from '@/components/join/types';
import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';
import { getProfile, getUser, loginPath } from '@/lib/auth/session';
import { data, type OrgPick } from '@/lib/data';
import { toOrgPick } from '@/lib/data/shared';
import { getDisplayPrices } from '@/lib/stripe/prices';
import { isPaidTier } from '@/lib/stripe/tiers';

export const metadata: Metadata = {
  title: 'Start your membership',
  description:
    'Choose the nonprofit your Ventura County Nonprofits membership is for, then continue to payment.',
  robots: { index: false, follow: true },
};

type SearchParams = Record<string, string | string[] | undefined>;

/** The signed-in person's own organization, for the picker to preselect. */
async function profileOrganization(orgId: string | null | undefined): Promise<OrgPick | null> {
  if (!orgId) return null;
  const [match] = await data.getOrganizationsByIds([orgId]);
  if (!match) return null;
  const organization = await data.getOrganizationBySlug(match.slug);
  return organization ? toOrgPick(organization) : null;
}

export default async function JoinStartPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const tier = typeof params.tier === 'string' ? params.tier : null;

  if (!isPaidTier(tier)) {
    return (
      <>
        <PageHeader
          title="Choose a plan"
          lead="Pick one of the member plans first, then choose your organization."
        />
        <Section className="pt-0 md:pt-0">
          <Container>
            <Button href="/join">See the plans</Button>
          </Container>
        </Section>
      </>
    );
  }

  const [user, prices] = await Promise.all([getUser(), getDisplayPrices()]);
  const price = prices[tier];

  if (!user) {
    return (
      <>
        <PageHeader
          title="Sign in to join"
          lead="Sign in with your email to choose your organization and continue to payment. We send you a sign-in link, so there is no password to remember."
        />
        <Section className="pt-0 md:pt-0">
          <Container>
            <div className="vcn-form">
              <PlanSummary tier={tier} price={price} />
              <div className="vcn-form-actions">
                <Button href={loginPath(`/join/start?tier=${tier}`)} icon="arrow">
                  Sign in to continue
                </Button>
              </div>
            </div>
          </Container>
        </Section>
      </>
    );
  }

  const profile = await getProfile();
  const initialOrganization = await profileOrganization(profile?.org_id);
  const featuredPriceText = prices.featured
    ? (prices.featured.formatted ?? PRICING_TO_BE_CONFIRMED)
    : null;

  return (
    <>
      <PageHeader
        title="Choose your organization"
        lead={`Pick the nonprofit your ${tier} membership is for. You pay on the next screen, through Stripe.`}
      />
      <Section className="pt-0 md:pt-0">
        <Container>
          <div className="vcn-form">
            <PlanSummary tier={tier} price={price} />
            {price ? null : (
              <Notice tone="gold" title="Payment is not set up yet.">
                <p>
                  Membership pricing is still to be confirmed. You can choose your organization now;
                  checkout opens once pricing is published.
                </p>
              </Notice>
            )}
            <JoinStartForm
              tier={tier}
              initialOrganization={initialOrganization}
              featuredPriceText={featuredPriceText}
            />
          </div>
        </Container>
      </Section>
    </>
  );
}
