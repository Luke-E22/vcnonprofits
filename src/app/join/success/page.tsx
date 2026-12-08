// /join/success: where Stripe Checkout sends a new member back (SPEC 3, 5.7). It welcomes them,
// says the claim is pending when nobody has claimed the profile, says who manages the membership
// when someone else already has, and says when the webhook has not written the membership yet.
// Without Stripe or a session it shows a plain confirmation. Not indexed. The title is neutral
// because the same URL also says "Checkout did not finish".

import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { Container, Section } from '@/components/site';
import { Button } from '@/components/ui';

import { loadSuccessView, type SuccessView } from '../_lib/success';

export const metadata: Metadata = {
  title: 'Membership checkout',
  description: 'Your membership checkout with Ventura County Nonprofits.',
  robots: { index: false, follow: false },
};

type SearchParams = Record<string, string | string[] | undefined>;

function Body({ children }: { children: ReactNode }) {
  return (
    <Section className="pt-0 md:pt-0">
      <Container>
        <div className="flex max-w-(--prose-max) flex-col gap-space-5">{children}</div>
      </Container>
    </Section>
  );
}

function Plain() {
  return (
    <>
      <PageHeader
        title="Thank you for joining"
        lead="Once your payment goes through, your membership shows on your dashboard."
      />
      <Body>
        <p className="t-body vcn-prose text-ink">
          If your organization&apos;s profile is not yours yet, find it in the Directory and claim
          it. Your profile shows as verified once the claim is approved.
        </p>
        <div className="flex flex-wrap gap-space-3">
          <Button href="/dashboard">Go to your dashboard</Button>
          <Button variant="secondary" href="/directory">
            Find your organization
          </Button>
        </div>
      </Body>
    </>
  );
}

function Incomplete() {
  return (
    <>
      <PageHeader
        title="Checkout did not finish"
        lead="Nothing was charged. Choose a plan to try again."
      />
      <Body>
        <div className="flex flex-wrap gap-space-3">
          <Button href="/join">See the plans</Button>
        </div>
      </Body>
    </>
  );
}

type WelcomeView = Extract<SuccessView, { kind: 'welcome' }>;

/** What to do next, by who holds the claim on the profile. */
function NextSteps({ claim, organization }: Pick<WelcomeView, 'claim' | 'organization'>) {
  if (claim === 'unclaimed') {
    return (
      <>
        <ol className="t-body vcn-prose flex list-decimal flex-col gap-space-2 pl-space-5 text-ink">
          <li>Finish your claim, so the profile shows as verified.</li>
          <li>
            Once we approve the claim, you can edit your profile, post to News and sign the Policy
            Agenda from your dashboard.
          </li>
        </ol>
        <div className="flex flex-wrap gap-space-3">
          <Button href={organization ? `/claim/${organization.slug}` : '/directory'} icon="arrow">
            Finish your claim
          </Button>
        </div>
      </>
    );
  }
  if (claim === 'claimed_by_other' && organization) {
    return (
      <>
        <p className="t-body vcn-prose text-ink">
          Let the person who claimed the profile know the membership is in place. They manage the
          profile, News posts and membership from their dashboard.
        </p>
        <div className="flex flex-wrap gap-space-3">
          <Button variant="secondary" href={`/directory/${organization.slug}`}>
            View the profile
          </Button>
        </div>
      </>
    );
  }
  return (
    <>
      <ol className="t-body vcn-prose flex list-decimal flex-col gap-space-2 pl-space-5 text-ink">
        <li>Update your profile: mission, website, donate link and cause areas.</li>
        <li>Post your first story to News, or connect your RSS feed.</li>
        <li>Read the Policy Agenda and sign on.</li>
      </ol>
      <div className="flex flex-wrap gap-space-3">
        <Button href="/dashboard" icon="arrow">
          Go to your dashboard
        </Button>
      </div>
    </>
  );
}

function Welcome({ view }: { view: WelcomeView }) {
  const { organization, planName, claim, membershipArrived } = view;
  const lead = organization
    ? `Thank you for joining on behalf of ${organization.name}.`
    : 'Thank you for joining.';
  return (
    <>
      <PageHeader title="Welcome to the coalition." lead={lead} />
      <Body>
        {membershipArrived ? (
          <Notice tone="kelp" title="Your membership is active.">
            {planName ? <p>Your plan: {planName}.</p> : null}
          </Notice>
        ) : (
          <Notice tone="pacific" title="Your membership is on its way. Refresh in a moment.">
            <p>
              Checkout is complete. It can take a moment for the membership to show on the
              organization&apos;s dashboard.
            </p>
          </Notice>
        )}
        {claim === 'unclaimed' ? (
          <Notice tone="gold" title="Your claim on this profile is pending.">
            <p>
              Membership and the claim are separate steps. Finish or check your claim on the claim
              page; the profile shows as verified once we approve it.
            </p>
          </Notice>
        ) : null}
        {claim === 'claimed_by_other' && organization ? (
          <Notice tone="pacific" title="Someone else has already claimed this profile.">
            <p>
              Your membership is for {organization.name}. The person who claimed the profile manages
              it.
            </p>
          </Notice>
        ) : null}

        <h2 className="t-heading-2 text-ink">Next steps</h2>
        <NextSteps claim={claim} organization={organization} />
      </Body>
    </>
  );
}

export default async function JoinSuccessPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const params = await searchParams;
  const sessionId = typeof params.session_id === 'string' ? params.session_id : null;
  const view = await loadSuccessView(sessionId);
  if (view.kind === 'incomplete') return <Incomplete />;
  if (view.kind === 'welcome') return <Welcome view={view} />;
  return <Plain />;
}
