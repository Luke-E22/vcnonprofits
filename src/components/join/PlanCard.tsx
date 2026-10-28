// One member plan on /join (SPEC 5.7, 8.1). A server component: the price comes in from
// getDisplayPrices() on the page and is never typed here.
//
// From md up the card is a subgrid of four rows (name, price, included list, button) that span the
// row PlanCards lays out, so the prices and lists line up across the three cards even though only
// the recommended card carries a Tag. Below md the cards stack and the same children flow as a
// column.

import { Check } from 'lucide-react';

import { Button, Tag } from '@/components/ui';
import type { DisplayPrice } from '@/lib/stripe/prices';
import { TIERS, type PaidTier } from '@/lib/stripe/tiers';

import { PRICING_TO_BE_CONFIRMED } from './types';

export interface PlanCardProps {
  tier: PaidTier;
  /** From getDisplayPrices(); null shows "Pricing to be confirmed". */
  price: DisplayPrice | null;
  /** The one plan whose button is primary. */
  recommended?: boolean;
}

/** "$240 a year" as Stripe reports it, or "Pricing to be confirmed" while no Price is set. */
export function planPriceText(price: DisplayPrice | null | undefined): string {
  return price?.formatted ?? PRICING_TO_BE_CONFIRMED;
}

/** Where a plan button goes: the start of the checkout flow (SPEC 5.7). */
export function planStartHref(tier: PaidTier): string {
  return `/join/start?tier=${tier}`;
}

/**
 * What every plan includes besides posting (SPEC 8.1). The posting quota is the cadence line under
 * the price, so it is not repeated here.
 */
export const PLAN_INCLUDES = [
  'Claimed and verified profile',
  'Policy Agenda sign-on',
  'RSS import',
] as const;

/** "Choose the monthly plan": sentence case, and different on each card. */
export function planButtonLabel(tier: PaidTier): string {
  return `Choose the ${tier} plan`;
}

export function PlanCard({ tier, price, recommended = false }: PlanCardProps) {
  const plan = TIERS[tier];
  const headingId = `plan-${tier}-heading`;
  return (
    <article
      aria-labelledby={headingId}
      className="flex flex-col gap-space-3 rounded-md border border-line bg-surface-raised p-space-5 md:row-span-4 md:grid md:grid-rows-subgrid"
    >
      {/* content-start: on a card without the Tag the name stays at the top of the shared row. */}
      <div className="flex flex-wrap content-start items-center gap-x-space-3 gap-y-space-2">
        <h3 id={headingId} className="t-heading-2 text-ink">
          {plan.name}
        </h3>
        {recommended ? <Tag>Recommended</Tag> : null}
      </div>
      <div className="flex flex-col gap-space-2">
        <p className={price?.formatted ? 't-heading-3 text-ink' : 't-body-strong text-ink-muted'}>
          {planPriceText(price)}
        </p>
        {/* [CONFIRM] SPEC 14 item 1: the cadence line reads the tiers as posting cadences, all
            billed annually. If Luke means billing frequency, the line changes in tiers.ts. */}
        <p className="t-body text-ink-muted">{plan.cadence}</p>
      </div>
      <ul className="mt-space-3 flex flex-col gap-space-2" aria-label={`Included in ${plan.name}`}>
        {PLAN_INCLUDES.map((item) => (
          <li key={item} className="t-body flex items-start gap-space-2 text-ink">
            <Check
              size={20}
              strokeWidth={1.75}
              aria-hidden="true"
              focusable="false"
              className="mt-space-1 shrink-0 text-ink-muted"
            />
            <span>{item}</span>
          </li>
        ))}
      </ul>
      <div className="mt-space-3">
        <Button variant={recommended ? 'primary' : 'secondary'} href={planStartHref(tier)}>
          {planButtonLabel(tier)}
        </Button>
      </div>
    </article>
  );
}
