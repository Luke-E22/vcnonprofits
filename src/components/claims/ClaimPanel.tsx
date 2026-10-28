import { loginHref } from '@/app/auth/next-path';
import { Notice } from '@/components/form';
import { Button } from '@/components/ui';
import { websiteDomain } from '@/lib/claims/domain';
import { CLAIM_COPY } from '@/lib/claims/form-state';
import type { ClaimOrganization, ClaimPageState, DomainPath } from '@/lib/claims/state';
import { formatDateLong } from '@/lib/data/format';
import { CLAIM_APPROVED_CLOSING } from '@/lib/email/templates/claim-approved';

import { DocumentClaimForm } from './DocumentClaimForm';
import { DomainClaimForm } from './DomainClaimForm';

export interface ClaimPanelProps {
  org: ClaimOrganization;
  state: ClaimPageState;
  /** The signed-in person, when there is one. */
  viewer: { userId: string; email: string | null } | null;
}

/** A plain POST to /auth/signout, so the person can come back with a different address. */
function SignOutButton() {
  return (
    <form action="/auth/signout" method="post">
      <Button type="submit" variant="quiet">
        Sign out
      </Button>
    </form>
  );
}

/** The claim already on a profile someone else holds (SPEC 5.10: a second claim is a dispute). */
function DisputeNotice({ org }: { org: ClaimOrganization }) {
  return (
    <Notice tone="gold" title="This profile is already claimed.">
      <p>
        If you run {org.name}, you can still claim it. Your claim goes to an admin as a dispute, and
        we will email you when it is decided.
      </p>
    </Notice>
  );
}

function workEmailText(domain: string | null, claimed: boolean): string {
  if (!domain) {
    return "If your email address ends in the domain of the organization's own website, that can confirm a claim. This profile has no website we can match, so you will need a document.";
  }
  return claimed
    ? `If your email address ends in ${domain}, the domain of the organization's website, you can claim with it in one step. Because the profile is already claimed, an admin decides.`
    : `If your email address ends in ${domain}, the domain of the organization's website, your claim is approved as soon as you make it.`;
}

function SignedOut({ org, preview }: { org: ClaimOrganization; preview: boolean }) {
  const domain = websiteDomain(org.website);
  const claimed = Boolean(org.claimed_by);
  return (
    <div className="flex flex-col gap-space-5">
      {claimed ? <DisputeNotice org={org} /> : null}
      <h2 className="t-heading-2">Two ways to show you run this organization</h2>
      <ol className="vcn-prose flex list-decimal flex-col gap-space-4 pl-space-5">
        <li>
          <p className="t-body-strong">Your work email</p>
          <p className="t-body">{workEmailText(domain, claimed)}</p>
        </li>
        <li>
          <p className="t-body-strong">A document</p>
          <p className="t-body">
            Upload an IRS determination letter or a board resolution that names you. We review it by
            hand and email you when it is decided.
          </p>
        </li>
      </ol>
      {preview ? (
        <Notice tone="pacific" title={CLAIM_COPY.notSetUp}>
          <p>
            This copy of the site runs without accounts, so you cannot sign in or claim a profile
            here. You can still use the Directory and Donor Match.
          </p>
        </Notice>
      ) : (
        <>
          <p className="t-body vcn-prose">
            Sign in with the email address you use for this organization. We will email you a link.
            No password.
          </p>
          <div>
            <Button href={loginHref(`/claim/${org.slug}`)} variant="primary">
              Sign in to claim
            </Button>
          </div>
        </>
      )}
      <p className="t-body-sm vcn-prose text-ink-muted">
        Claiming is free. Membership is a separate step you can take once your profile is verified.
      </p>
    </div>
  );
}

function domainUnavailableText(
  domain: Extract<DomainPath, { available: false }>,
  email: string | null,
): string {
  switch (domain.reason) {
    case 'no_website':
      return 'This profile has no website on file, so an email address cannot confirm the claim. Upload a document below.';
    case 'shared_website':
      return "This profile's website is on an address other people share, such as a site builder, a social profile, a page on another organization's site, or a government or school site, so an email address cannot confirm the claim. Upload a document below.";
    case 'mismatch':
      return `You are signed in as ${email ?? 'an address'}, which does not end in ${domain.websiteDomain}, the domain of the organization's website. Sign in with your ${domain.websiteDomain} address, or upload a document below.`;
    case 'unconfirmed_email':
      return 'Your email address is not confirmed yet. Open the sign-in link we emailed you, or upload a document below.';
    default:
      return 'We could not read an email address on your account. Upload a document below.';
  }
}

function OpenClaim({
  org,
  state,
  viewer,
}: {
  org: ClaimOrganization;
  state: Extract<ClaimPageState, { kind: 'open' }>;
  viewer: { userId: string; email: string | null };
}) {
  const { domain, dispute } = state;
  const domainPrimary = domain.available && !dispute;
  return (
    <div className="flex flex-col gap-space-7">
      {dispute ? <DisputeNotice org={org} /> : null}
      {state.lastRejected ? (
        <Notice tone="pacific" title="Your last claim was not approved.">
          <p>You can claim again with a document that names you.</p>
        </Notice>
      ) : null}

      <section aria-labelledby="claim-domain-heading" className="flex flex-col gap-space-4">
        <h2 id="claim-domain-heading" className="t-heading-2">
          Use your work email
        </h2>
        {domain.available ? (
          <>
            <p className="t-body vcn-prose">
              You are signed in as {viewer.email}, which matches {domain.domain}, the domain of the
              organization&apos;s website.{' '}
              {dispute
                ? 'Because someone else holds the profile, an admin reviews this claim.'
                : 'Your profile is verified as soon as you claim it.'}
            </p>
            <DomainClaimForm slug={org.slug} domain={domain.domain} dispute={dispute} />
          </>
        ) : (
          <>
            <p className="t-body vcn-prose">{domainUnavailableText(domain, viewer.email)}</p>
            {domain.reason === 'mismatch' ? (
              <div>
                <SignOutButton />
              </div>
            ) : null}
          </>
        )}
      </section>

      <section aria-labelledby="claim-document-heading" className="flex flex-col gap-space-4">
        <h2 id="claim-document-heading" className="t-heading-2">
          Upload a document
        </h2>
        <p className="t-body vcn-prose">
          An IRS determination letter or a board resolution that names you. We review it by hand and
          email you when it is decided. Nothing on the profile changes until then.
        </p>
        <DocumentClaimForm
          slug={org.slug}
          orgId={org.id}
          userId={viewer.userId}
          primary={!domainPrimary}
        />
      </section>
    </div>
  );
}

/**
 * The person who manages this profile. Until the organization joins, membership is offered here,
 * which is where an email domain claim lands the moment it is approved (SPEC 5.10).
 */
function Owner({ org, membership }: { org: ClaimOrganization; membership: boolean }) {
  if (membership) {
    return (
      <div className="vcn-form">
        <Notice tone="kelp" title="You manage this profile.">
          <p>Update it, post news and sign the agenda from your dashboard.</p>
        </Notice>
        <div>
          <Button href="/dashboard" variant="primary" icon="arrow">
            Go to your dashboard
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="vcn-form">
      <Notice tone="kelp" title="You manage this profile.">
        <p>
          {org.verified
            ? CLAIM_APPROVED_CLOSING
            : 'Join to post news and sign the agenda. You can update the profile from your dashboard.'}
        </p>
      </Notice>
      <div className="vcn-form-actions">
        <Button href="/join" variant="primary" icon="arrow">
          Join the coalition
        </Button>
        <Button href="/dashboard" variant="secondary">
          Go to your dashboard
        </Button>
      </div>
    </div>
  );
}

/** The body of /claim/[slug] for each claim page state (SPEC 5.10). */
export function ClaimPanel({ org, state, viewer }: ClaimPanelProps) {
  switch (state.kind) {
    case 'signed_out':
      return <SignedOut org={org} preview={state.preview} />;
    case 'owner':
      return <Owner org={org} membership={state.membership} />;
    case 'pending':
      return (
        <div className="vcn-form">
          <Notice tone="pacific" title="Your claim is with us.">
            <p>
              {state.dispute
                ? 'Someone else already holds this profile, so an admin will look at both claims. We will email you when it is decided.'
                : 'We review every claim by hand and will email you when it is decided. Nothing on the profile changes until then.'}
            </p>
            <p>Sent {formatDateLong(state.claim.created_at)}.</p>
          </Notice>
        </div>
      );
    case 'superseded':
      return (
        <div className="vcn-form">
          <Notice tone="pacific" title="This profile is now managed by someone else.">
            <p>
              Your claim was approved earlier, and the profile has since moved to someone else.
              Reply to your approval email if you think that is a mistake.
            </p>
          </Notice>
        </div>
      );
    case 'other_org':
      return (
        <div className="vcn-form">
          <Notice tone="pacific" title="Your account already manages another organization.">
            <p>
              One account manages one organization&apos;s profile. To claim {org.name}, sign in with
              a different email address.
            </p>
          </Notice>
          <div className="vcn-form-actions">
            <Button href="/dashboard" variant="secondary">
              Go to your dashboard
            </Button>
            <SignOutButton />
          </div>
        </div>
      );
    case 'open':
      return viewer ? <OpenClaim org={org} state={state} viewer={viewer} /> : null;
  }
}
