'use client';

import { useActionState } from 'react';
import { SelectField, SubmitButton } from '@/components/form';
import { IDLE_STATE, textDefault, type AdminAction } from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

const TIER_OPTIONS = [
  { value: 'founding', label: 'Founding: unlimited posts and Featured' },
  { value: 'weekly', label: 'Weekly: 52 posts a year' },
  { value: 'monthly', label: 'Monthly: 12 posts a year' },
  { value: 'quarterly', label: 'Quarterly: 4 posts a year' },
];

/**
 * Create or change a comped membership, the row that lets an organization post News without
 * paying (SPEC 8.1). Stripe never bills it.
 */
export function MembershipCompForm({
  action,
  organizationId,
  organizationName,
  tier,
  submitLabel,
}: {
  action: AdminAction;
  organizationId: string;
  organizationName: string;
  /** The tier the select starts on. */
  tier: string;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  return (
    <form
      action={formAction}
      className="vcn-form"
      aria-label={`Comped membership for ${organizationName}`}
    >
      <input type="hidden" name="id" value={organizationId} />
      <SelectField
        id="membership-tier"
        name="tier"
        label="Comped tier"
        hint="The founding tier includes Featured. For another comped tier, use Featured comp above if it should be Featured."
        options={TIER_OPTIONS}
        defaultValue={textDefault(state.values, 'tier', tier)}
        error={state.fieldErrors.tier}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton variant="secondary" pendingLabel="Saving">
          {submitLabel}
        </SubmitButton>
      </div>
    </form>
  );
}
