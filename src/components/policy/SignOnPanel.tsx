import Link from 'next/link';

import { Button, Tag } from '@/components/ui';
import type { SignedOrganization } from '@/lib/data/types';

import { signOnLine, unlistedSignOnLine } from './format';
import { SignOnForm } from './SignOnForm';
import type { SignOnAction, SignOnViewer } from './types';

/**
 * The sign-on panel of a position (SPEC 5.9): the count, what the reader can do, then the
 * organizations that signed, linked to their profiles. The list is exactly what the data layer
 * returns, which leaves out any organization whose profile is not public (revoked, or hidden or
 * merged by an admin), and a muted line says how many were left out. The ask comes before the
 * list (BRAND.md: lead with the ask). Only a member of a verified organization whose profile is
 * public sees Sign on, or Signed once their organization has signed (getSignOnViewer); everyone
 * else, and everyone in preview mode, is asked to claim their profile first.
 */
export interface SignOnPanelProps {
  slug: string;
  count: number;
  organizations: readonly SignedOrganization[];
  viewer: SignOnViewer;
  action: SignOnAction;
  className?: string;
}

export const SIGN_ON_HEADING_ID = 'sign-on-heading';

function ClaimPrompt() {
  return (
    <div className="flex flex-col items-start gap-space-3">
      <p className="t-body">Claim your profile to sign on.</p>
      <Button href="/claim" variant="secondary" icon="arrow">
        Find your organization
      </Button>
    </div>
  );
}

function MemberAction({
  slug,
  viewer,
  action,
}: {
  slug: string;
  viewer: Extract<SignOnViewer, { kind: 'member' }>;
  action: SignOnAction;
}) {
  if (viewer.signed) {
    return (
      <div className="flex flex-col items-start gap-space-2">
        <Tag tone="kelp" icon="check">
          Signed
        </Tag>
        <p className="t-body-sm text-ink-muted">{viewer.orgName} has signed this position.</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col items-start gap-space-3">
      <p className="t-body">Sign for {viewer.orgName}.</p>
      <SignOnForm slug={slug} action={action} />
    </div>
  );
}

export function SignOnPanel({
  slug,
  count,
  organizations,
  viewer,
  action,
  className,
}: SignOnPanelProps) {
  const unlisted = unlistedSignOnLine(count, organizations.length);
  return (
    <aside
      aria-labelledby={SIGN_ON_HEADING_ID}
      className={[
        'flex flex-col gap-space-4 rounded-lg border border-line bg-surface-raised p-space-5',
        className,
      ]
        .filter(Boolean)
        .join(' ')}
    >
      <h2 id={SIGN_ON_HEADING_ID} className="t-heading-2">
        Sign-ons
      </h2>
      <p className="t-body-strong">{signOnLine(count)}</p>
      {viewer.kind === 'member' ? (
        <MemberAction slug={slug} viewer={viewer} action={action} />
      ) : (
        <ClaimPrompt />
      )}
      {organizations.length > 0 ? (
        <ul className="flex flex-col border-t border-line">
          {organizations.map((organization) => (
            <li
              key={organization.slug}
              className="flex flex-wrap items-baseline justify-between gap-x-space-3 border-b border-line"
            >
              <Link
                href={`/directory/${organization.slug}`}
                className="t-body inline-flex min-h-11 items-center text-link underline underline-offset-[3px]"
              >
                {organization.name}
              </Link>
              {organization.city ? (
                <span className="t-body-sm text-ink-muted">{organization.city}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {unlisted ? <p className="t-body-sm text-ink-muted">{unlisted}</p> : null}
    </aside>
  );
}
