import type { ReactNode } from 'react';

import type { MembershipView } from '@/app/dashboard/_lib/membership';
import { Notice } from '@/components/form';
import { Button, Tag } from '@/components/ui';

/**
 * The plan, status, renewal date and grace notice for the Membership tab, from describeMembership.
 * The billing button and the Featured card are passed in, since they run actions.
 */
export interface MembershipSummaryProps {
  view: MembershipView;
  /** The "Manage billing" form, shown only when view.showManageBilling. */
  billing?: ReactNode;
}

export function MembershipSummary({ view, billing }: MembershipSummaryProps) {
  if (view.kind === 'none') {
    return (
      <div className="flex flex-col items-start gap-space-3 rounded-md border border-line bg-surface-raised p-space-5 md:p-space-6">
        <div className="flex flex-wrap items-center gap-space-3">
          <h2 className="t-heading-2 text-ink">You do not have a membership yet</h2>
          {view.featuredOn ? <Tag tone="gold">Featured</Tag> : null}
        </div>
        {view.featuredNote ? <p className="t-body-sm text-ink-muted">{view.featuredNote}</p> : null}
        <p className="t-body vcn-prose text-ink">
          Membership puts your news on the county feed, lets you connect an RSS feed and makes you
          eligible for Featured placement in Donor Match.
        </p>
        <Button href="/join" icon="arrow">
          See membership plans
        </Button>
      </div>
    );
  }

  const rows: Array<[string, string]> = [];
  if (view.planName) rows.push(['Plan', view.planName]);
  if (view.postsLine) rows.push(['News posts', view.postsLine]);
  if (view.statusLabel) rows.push(['Status', view.statusLabel]);
  if (view.renewalDate) rows.push(['Renewal date', view.renewalDate]);

  const comped = view.kind === 'founding' || view.kind === 'complimentary';

  return (
    <div className="flex flex-col gap-space-5">
      {view.grace ? (
        <Notice tone="gold" title={view.grace.title}>
          <p>{view.grace.body}</p>
        </Notice>
      ) : null}
      <div className="flex flex-col gap-space-4 rounded-md border border-line bg-surface-raised p-space-5 md:p-space-6">
        <div className="flex flex-wrap items-center gap-space-3">
          <h2 className="t-heading-2 text-ink">Your membership</h2>
          {view.featuredOn ? <Tag tone="gold">Featured</Tag> : null}
        </div>
        <dl className="grid gap-x-space-6 gap-y-space-3 sm:grid-cols-[max-content_1fr]">
          {rows.map(([term, detail]) => (
            <div key={term} className="contents">
              <dt className="t-label text-ink-muted sm:pt-space-1">{term}</dt>
              <dd className="t-body text-ink">{detail}</dd>
            </div>
          ))}
        </dl>
        {view.featuredNote ? <p className="t-body-sm text-ink-muted">{view.featuredNote}</p> : null}
        {comped ? (
          <p className="t-body-sm text-ink-muted">
            {view.kind === 'founding'
              ? 'Founding partners hold every membership benefit, unlimited posts and Featured placement, with nothing to bill.'
              : 'Your membership is complimentary, so there is nothing to bill.'}
          </p>
        ) : null}
        {view.showManageBilling ? (
          <div className="flex flex-col items-start gap-space-2">
            {billing}
            <p className="t-body-sm text-ink-muted">
              Change your plan, update your card, see invoices or cancel on Stripe&apos;s billing
              page.
            </p>
          </div>
        ) : null}
      </div>

      {view.kind === 'ended' && view.showJoin ? (
        <div className="flex flex-col items-start gap-space-3 rounded-md border border-line bg-surface-raised p-space-5 md:p-space-6">
          <h2 className="t-heading-2 text-ink">Your membership has ended</h2>
          <p className="t-body vcn-prose text-ink">
            Your profile stays verified. Join again to post to News and to be eligible for Featured
            placement.
          </p>
          <Button href="/join" icon="arrow">
            See membership plans
          </Button>
        </div>
      ) : null}
    </div>
  );
}
