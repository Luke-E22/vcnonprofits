// The Featured add-on on /join (SPEC 5.7, 8.1): what Featured means in Donor Match, its price
// from Stripe, the cap per cause area when one is set, and the waitlist when the chosen
// organization's cause is full. A server component; the waitlist form inside is the client part.

import { Tag } from '@/components/ui';
import { causeLabel } from '@/data/cause-areas';
import type { DisplayPrice } from '@/lib/stripe/prices';
import { FEATURED } from '@/lib/stripe/tiers';

import { FeaturedWaitlistForm } from './FeaturedWaitlistForm';
import { planPriceText } from './PlanCard';
import { listOf } from './text';

export interface FeaturedCardProps {
  /** From getDisplayPrices().featured; null shows "Pricing to be confirmed". */
  price: DisplayPrice | null;
  /** settings featured.cap_per_cause as a positive whole number, or null when no cap is set. */
  capPerCause: number | null;
  /** The organization the reader is joining for, when the page knows it. */
  organization: { id: string; name: string } | null;
  /** Cause keys whose cap is reached for that organization (featuredCausesFull). */
  fullCauses: readonly string[];
}

/** "Featured is limited to 3 organizations in each cause area." */
export function capLine(cap: number): string {
  return `Featured is limited to ${cap} ${cap === 1 ? 'organization' : 'organizations'} in each cause area.`;
}

export function FeaturedCard({ price, capPerCause, organization, fullCauses }: FeaturedCardProps) {
  const waitlist = organization !== null && fullCauses.length > 0;
  return (
    <article
      aria-labelledby="featured-addon-heading"
      className="flex flex-col gap-space-4 rounded-md border border-line bg-surface-raised p-space-5"
    >
      <div className="flex flex-wrap items-center gap-space-3">
        <h2 id="featured-addon-heading" className="t-heading-2 text-ink">
          {FEATURED.name}
        </h2>
        <Tag tone="gold">Featured</Tag>
      </div>
      <p className="t-body vcn-prose text-ink">
        With Featured, your nonprofit can appear at the top of Donor Match results, under the gold
        Featured tag, when it meets the minimum match score for a donor&apos;s answers. We label
        Featured organizations on every results page and tell donors that each one also had to match
        their answers.
      </p>
      <p className={price?.formatted ? 't-heading-3 text-ink' : 't-body-strong text-ink-muted'}>
        {planPriceText(price)}
      </p>
      <p className="t-body text-ink-muted">Featured needs an active membership.</p>
      {capPerCause !== null ? (
        <p className="t-body text-ink-muted">{capLine(capPerCause)}</p>
      ) : null}
      {waitlist ? (
        <div className="flex flex-col items-start gap-space-3 border-t border-line pt-space-4">
          <Tag>Waitlist</Tag>
          <p className="t-body vcn-prose text-ink">
            Featured is full in {listOf(fullCauses.map(causeLabel))} for now. Leave an email to put{' '}
            {organization.name} on the waitlist.
          </p>
          <FeaturedWaitlistForm
            orgId={organization.id}
            causes={fullCauses.map((key) => ({ key, label: causeLabel(key) }))}
          />
        </div>
      ) : (
        <p className="t-body text-ink-muted">
          Add Featured when you choose a plan, or later from your dashboard.
        </p>
      )}
    </article>
  );
}
