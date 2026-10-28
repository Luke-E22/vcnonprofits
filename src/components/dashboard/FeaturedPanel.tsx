'use client';

import { useActionState } from 'react';

import { FEATURED_CONFIRM_LABEL } from '@/app/dashboard/_lib/schemas';
import { IDLE_STATE, textValue, type FeaturedState } from '@/app/dashboard/_lib/state';
import { CheckboxField, FormMessage, Notice, SubmitButton, TextField } from '@/components/form';
import { Tag } from '@/components/ui';

import type { DashboardAction } from './useDashboardAction';

export interface FeaturedPanelProps {
  addAction: DashboardAction<FeaturedState>;
  waitlistAction: DashboardAction;
  /** The Featured price as Stripe formats it ("$240 a year"), or null while it is not set. */
  price: string | null;
  /** Cause area labels whose Featured cap is reached; non-empty shows the waitlist instead. */
  capFull: readonly string[];
  /** Prefills the waitlist email. */
  defaultEmail: string | null;
}

/**
 * The Featured add-on upsell (SPEC 5.11, 8.1, 8.2): the price, what Featured means, and a confirm
 * box that must be checked before the saved card is charged. When the per-cause cap is reached,
 * the waitlist form takes its place.
 */
export function FeaturedPanel({
  addAction,
  waitlistAction,
  price,
  capFull,
  defaultEmail,
}: FeaturedPanelProps) {
  const [state, formAction] = useActionState<FeaturedState, FormData>(addAction, IDLE_STATE);
  const full = state.capFull && state.capFull.length > 0 ? state.capFull : capFull;

  return (
    <section
      aria-labelledby="featured-heading"
      className="flex flex-col gap-space-4 rounded-md border border-line bg-surface-raised p-space-5 md:p-space-6"
    >
      <div className="flex flex-wrap items-center gap-space-3">
        <h2 id="featured-heading" className="t-heading-2 text-ink">
          Featured add-on
        </h2>
        <Tag tone="gold">Featured</Tag>
      </div>
      <p className="t-body vcn-prose text-ink">
        Featured members can take one of the Featured places at the top of Donor Match results when
        they clear the minimum match score for a donor&apos;s answers. Every Featured result carries
        the gold Featured tag, and so does your profile.
      </p>

      {full.length > 0 ? (
        <WaitlistForm action={waitlistAction} causes={full} defaultEmail={defaultEmail} />
      ) : state.status === 'success' ? (
        <Notice tone="kelp" title={state.message ?? 'Featured is added.'} />
      ) : price === null ? (
        <p className="t-body-strong text-ink">Pricing to be confirmed.</p>
      ) : (
        <form action={formAction} className="vcn-form" aria-label="Add Featured">
          <p className="t-body-strong text-ink">{price}</p>
          <p className="t-body-sm text-ink-muted">
            The first charge is prorated to your renewal date, then Featured renews with your
            membership. It goes on the card you already have on file.
          </p>
          <CheckboxField
            id="confirm"
            label={FEATURED_CONFIRM_LABEL}
            error={state.fieldErrors.confirm}
          />
          <FormMessage error={state.status === 'error' ? state.message : null} />
          <div className="vcn-form-actions">
            <SubmitButton variant="secondary" pendingLabel="Charging">
              Add Featured
            </SubmitButton>
          </div>
        </form>
      )}
    </section>
  );
}

interface WaitlistFormProps {
  action: DashboardAction;
  causes: readonly string[];
  defaultEmail: string | null;
}

function WaitlistForm({ action, causes, defaultEmail }: WaitlistFormProps) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  if (state.status === 'success') {
    return <Notice tone="kelp" title={state.message ?? 'You are on the waitlist.'} />;
  }
  return (
    <form action={formAction} className="vcn-form" aria-label="Featured waitlist">
      <Notice tone="gold" title="Featured placement is full for your cause areas.">
        <p>Full now: {causes.join(', ')}. Join the waitlist to be considered when a place opens.</p>
      </Notice>
      <TextField
        id="waitlist-email"
        name="email"
        type="email"
        label="Email"
        autoComplete="email"
        defaultValue={textValue(state.values, 'email', defaultEmail ?? '')}
        error={state.fieldErrors.email}
      />
      <FormMessage error={state.status === 'error' ? state.message : null} />
      <div className="vcn-form-actions">
        <SubmitButton variant="secondary" pendingLabel="Joining">
          Join the waitlist
        </SubmitButton>
      </div>
    </form>
  );
}
