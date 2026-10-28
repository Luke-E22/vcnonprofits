'use client';

import { useActionState } from 'react';
import { CheckboxField, SubmitButton } from '@/components/form';
import { checkedDefault, IDLE_STATE, type AdminAction } from '@/lib/admin/action-state';
import { hiddenFromSiteHint } from '@/lib/admin/labels';
import { ActionMessage } from './AdminActionForm';

export interface OrganizationQuickEditProps {
  action: AdminAction;
  organization: {
    id: string;
    name: string;
    donor_match_eligible: boolean;
    featured_comped: boolean;
    founding_partner: boolean;
    /** The admin hide (organizations.admin_hidden), not the IRS status. */
    admin_hidden: boolean;
    /** Set when it is the source of a merge: unhiding it undoes the merge. */
    merged: boolean;
  };
}

/**
 * The row edit in the Organizations table (SPEC 5.12 "inline edit"): the flags an admin changes
 * most, without leaving the list. Closed until asked for, so fifty rows stay readable, and left
 * open after a save so its message stays in view. The full edit page has everything else.
 */
export function OrganizationQuickEdit({ action, organization }: OrganizationQuickEditProps) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  const values = state.values;
  const field = (name: string) => `quick-${organization.id}-${name}`;
  return (
    <details>
      <summary className="vcn-btn vcn-btn-quiet w-fit list-none [&::-webkit-details-marker]:hidden">
        Quick edit<span className="sr-only"> {organization.name}</span>
      </summary>
      <form
        action={formAction}
        className="flex min-w-60 flex-col gap-space-1 pt-space-2"
        aria-label={`Quick edit ${organization.name}`}
      >
        <input type="hidden" name="id" value={organization.id} />
        <CheckboxField
          id={field('donor_match_eligible')}
          name="donor_match_eligible"
          label="Eligible for Donor Match"
          defaultChecked={checkedDefault(
            values,
            'donor_match_eligible',
            organization.donor_match_eligible,
          )}
        />
        <CheckboxField
          id={field('featured_comped')}
          name="featured_comped"
          label="Featured comp"
          defaultChecked={checkedDefault(values, 'featured_comped', organization.featured_comped)}
        />
        <CheckboxField
          id={field('founding_partner')}
          name="founding_partner"
          label="Founding partner"
          defaultChecked={checkedDefault(values, 'founding_partner', organization.founding_partner)}
        />
        <CheckboxField
          id={field('admin_hidden')}
          name="admin_hidden"
          label="Hidden from the site"
          hint={hiddenFromSiteHint(organization.merged)}
          defaultChecked={checkedDefault(values, 'admin_hidden', organization.admin_hidden)}
        />
        <ActionMessage state={state} />
        <div>
          <SubmitButton variant="secondary" pendingLabel="Saving">
            Save
            <span className="sr-only"> {organization.name}</span>
          </SubmitButton>
        </div>
      </form>
    </details>
  );
}
