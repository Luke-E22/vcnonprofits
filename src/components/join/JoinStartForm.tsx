'use client';

// The form on /join/start (SPEC 5.7): the organization, the Featured add-on when its price
// exists, and "Continue to payment", which runs startCheckout and lands on Stripe Checkout. When
// Featured is full for the organization's cause, the waitlist form appears under it.

import { useActionState } from 'react';

import { startCheckout } from '@/app/join/actions';
import { CheckboxField, SubmitButton } from '@/components/form';
import type { OrgPick } from '@/lib/data/types';
import type { PaidTier } from '@/lib/stripe/tiers';

import { FeaturedWaitlistForm } from './FeaturedWaitlistForm';
import { JoinNotice } from './JoinNotice';
import { OrgPicker } from './OrgPicker';
import { INITIAL_CHECKOUT_STATE } from './types';

export interface JoinStartFormProps {
  tier: PaidTier;
  /** The signed-in person's own organization, preselected. */
  initialOrganization: OrgPick | null;
  /** The Featured add-on price text; null hides the add-on because no Price is set. */
  featuredPriceText: string | null;
  /** Passed through to the picker, for tests. */
  searchDebounceMs?: number;
}

export function JoinStartForm({
  tier,
  initialOrganization,
  featuredPriceText,
  searchDebounceMs,
}: JoinStartFormProps) {
  const [state, formAction] = useActionState(startCheckout, INITIAL_CHECKOUT_STATE);
  const failed = state.status === 'error' ? state : null;

  return (
    <div className="flex w-full flex-col gap-space-7">
      <form action={formAction} className="vcn-form">
        <input type="hidden" name="tier" value={tier} />
        <OrgPicker
          initial={initialOrganization}
          error={failed?.orgError ?? null}
          errorSignal={failed ?? undefined}
          debounceMs={searchDebounceMs}
          idPrefix="join-org"
        />
        {featuredPriceText !== null ? (
          <CheckboxField
            id="join-featured"
            name="featured"
            label="Add Featured placement in Donor Match"
            hint={`${featuredPriceText}, on top of your plan. Featured members carry the gold Featured tag in Donor Match results and on their profile.`}
            // React resets the form after the action runs; the submitted choice comes back here.
            defaultChecked={failed?.values.featured ?? false}
          />
        ) : null}
        {/* Next to the button, where the person is looking when the action answers. */}
        {failed?.notice ? <JoinNotice notice={failed.notice} /> : null}
        <div className="vcn-form-actions">
          <SubmitButton pendingLabel="Opening payment">Continue to payment</SubmitButton>
        </div>
      </form>

      {failed?.waitlist ? (
        <section aria-labelledby="join-waitlist-heading" className="vcn-form">
          <h2 id="join-waitlist-heading" className="t-heading-2 text-ink">
            Featured waitlist
          </h2>
          <p className="t-body text-ink-muted">
            Leave an email for the Featured waitlist. You can still continue to payment without
            Featured.
          </p>
          <FeaturedWaitlistForm
            orgId={failed.waitlist.orgId}
            causes={failed.waitlist.causes}
            idPrefix="join-waitlist"
          />
        </section>
      ) : null}
    </div>
  );
}
