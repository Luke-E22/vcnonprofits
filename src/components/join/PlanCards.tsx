// The three member plans in a row (SPEC 5.7): one card per paid tier, one primary button. Each
// PlanCard spans four rows of this grid from md up and lays its parts on them as a subgrid.

import type { DisplayPrices } from '@/lib/stripe/prices';
import { PAID_TIERS, type PaidTier } from '@/lib/stripe/tiers';

import { cx } from '../ui/shared';
import { PlanCard } from './PlanCard';

/**
 * Monthly is the recommended plan. It is the middle of the three, so the primary button steers
 * no one to the lightest or the heaviest plan, and a story a month fits a nonprofit that already
 * sends a monthly newsletter or update. BRAND.md allows one primary button per view, so the other
 * two plans carry secondary buttons.
 */
export const RECOMMENDED_TIER: PaidTier = 'monthly';

export interface PlanCardsProps {
  prices: Pick<DisplayPrices, PaidTier>;
  className?: string;
}

export function PlanCards({ prices, className }: PlanCardsProps) {
  return (
    <div className={cx('grid grid-cols-1 gap-space-5 md:grid-cols-3', className)}>
      {PAID_TIERS.map((tier) => (
        <PlanCard
          key={tier}
          tier={tier}
          price={prices[tier]}
          recommended={tier === RECOMMENDED_TIER}
        />
      ))}
    </div>
  );
}
