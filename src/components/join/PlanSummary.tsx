// The chosen plan at the top of /join/start, with a quiet way back to the plans.

import { Button } from '@/components/ui';
import type { DisplayPrice } from '@/lib/stripe/prices';
import { TIERS, type PaidTier } from '@/lib/stripe/tiers';

import { planPriceText } from './PlanCard';

export interface PlanSummaryProps {
  tier: PaidTier;
  price: DisplayPrice | null;
}

export function PlanSummary({ tier, price }: PlanSummaryProps) {
  const plan = TIERS[tier];
  return (
    <div className="flex w-full flex-wrap items-center justify-between gap-space-3 rounded-md border border-line bg-surface-raised p-space-5">
      <div className="flex flex-col gap-space-1">
        <p className="t-label text-ink-muted">Your plan</p>
        <p className="t-heading-3 text-ink">{plan.name}</p>
        <p className="t-body-sm text-ink-muted">{planPriceText(price)}</p>
        {/* [CONFIRM] SPEC 14 item 1: cadence copy from tiers.ts. */}
        <p className="t-body-sm text-ink-muted">{plan.cadence}</p>
      </div>
      <Button variant="quiet" href="/join">
        Change plan
      </Button>
    </div>
  );
}
