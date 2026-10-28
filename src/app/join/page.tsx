// /join: membership plans and the Featured add-on (SPEC 5.7, 8.1). Prices come from Stripe
// through getDisplayPrices; with no Stripe key or Price id a card says "Pricing to be confirmed".
// Nothing here speaks to how membership fees are treated until SPEC 12 and 14 item 7 are settled.

import type { Metadata } from 'next';

import { PageHeader } from '@/components/content';
import { FeaturedCard } from '@/components/join/FeaturedCard';
import { PlanCards } from '@/components/join/PlanCards';
import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';
import { getProfile } from '@/lib/auth/session';
import { data } from '@/lib/data';
import { getDisplayPrices } from '@/lib/stripe/prices';

import { fullCausesFor, readFeaturedCap } from './_lib/featured';

export const metadata: Metadata = {
  title: 'Join the coalition',
  description:
    'Membership for Ventura County nonprofits: a verified profile in the Directory, your news on the county feed and a seat at the table on the Policy Agenda.',
};

type SearchParams = Record<string, string | string[] | undefined>;

type ChosenOrganization = { id: string; name: string; cause_areas: string[] };

const SLUG_MAX_LENGTH = 200;

/**
 * The organization the reader is joining for: ?org=<slug> when a page links here with one, else
 * the signed-in member's own organization. Null in preview mode without ?org.
 */
async function chosenOrganization(param: SearchParams['org']): Promise<ChosenOrganization | null> {
  const slug = typeof param === 'string' ? param.trim().slice(0, SLUG_MAX_LENGTH) : '';
  if (slug) {
    const org = await data.getOrganizationBySlug(slug);
    return org ? { id: org.id, name: org.name, cause_areas: org.cause_areas } : null;
  }
  const profile = await getProfile();
  if (!profile?.org_id) return null;
  const [org] = await data.getOrganizationsByIds([profile.org_id]);
  return org ? { id: org.id, name: org.name, cause_areas: org.cause_areas } : null;
}

export default async function JoinPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const params = await searchParams;
  const [prices, cap, organization] = await Promise.all([
    getDisplayPrices(),
    readFeaturedCap(),
    chosenOrganization(params.org),
  ]);
  // A failed count leaves the card explaining Featured rather than failing the page.
  const fullCauses = organization
    ? await fullCausesFor(organization.cause_areas, cap).catch((error: unknown) => {
        console.warn(
          '[join] Could not count Featured organizations:',
          error instanceof Error ? error.message : error,
        );
        return [];
      })
    : [];

  return (
    <>
      <PageHeader title="Join the coalition">
        <ul className="t-lead vcn-prose flex flex-col gap-space-1 text-ink-muted">
          <li>Your profile in the Directory, claimed and verified.</li>
          <li>Your news on the county feed.</li>
          <li>A seat at the table when the coalition speaks to the county.</li>
        </ul>
      </PageHeader>

      <Section aria-labelledby="plans-heading" className="pt-0 md:pt-0">
        <Container>
          <h2 id="plans-heading" className="t-heading-1 text-ink">
            Member plans
          </h2>
          <p className="t-body vcn-prose mt-space-3 text-ink-muted">
            Every plan includes a claimed and verified profile, Policy Agenda sign-on and RSS
            import. The plans differ in how often you post to News.
          </p>
          <PlanCards prices={prices} className="mt-space-6" />
          <div className="mt-space-5">
            <Button variant="quiet" href="/dashboard">
              Already a member? Go to your dashboard
            </Button>
          </div>
        </Container>
      </Section>

      <Section className="pt-0 md:pt-0">
        <Container>
          <FeaturedCard
            price={prices.featured}
            capPerCause={cap}
            organization={organization}
            fullCauses={fullCauses}
          />
        </Container>
      </Section>
    </>
  );
}
