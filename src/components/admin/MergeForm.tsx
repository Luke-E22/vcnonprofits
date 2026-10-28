'use client';

import { useActionState } from 'react';
import { CheckboxField, SubmitButton, TextField } from '@/components/form';
import {
  checkedDefault,
  IDLE_STATE,
  textDefault,
  type AdminAction,
} from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

/** "Merge into": move everything to another organization by EIN, then hide this one (SPEC 5.12). */
export function MergeForm({
  action,
  organizationId,
  organizationName,
}: {
  action: AdminAction;
  organizationId: string;
  organizationName: string;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  const values = state.status === 'error' ? state.values : null;
  return (
    <form action={formAction} className="vcn-form" aria-label={`Merge ${organizationName}`}>
      <input type="hidden" name="id" value={organizationId} />
      <TextField
        id="target_ein"
        label="Target EIN"
        hint="The organization that stays. Its News, claims, RSS feeds, sign-ons and membership slot receive this one's."
        inputMode="numeric"
        autoComplete="off"
        defaultValue={textDefault(values, 'target_ein', '')}
        error={state.fieldErrors.target_ein}
      />
      <CheckboxField
        id="confirm"
        label={`Hide ${organizationName} after the merge`}
        hint="It is marked IRS status unknown, taken out of Donor Match and recorded as merged, so the Data screen can hide it again if the IRS refresh shows it. Nothing is deleted."
        defaultChecked={checkedDefault(values, 'confirm', false)}
        error={state.fieldErrors.confirm}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton variant="secondary" pendingLabel="Merging">
          Merge into the target
        </SubmitButton>
      </div>
    </form>
  );
}
