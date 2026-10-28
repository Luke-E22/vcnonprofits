'use client';

import { useActionState } from 'react';
import { CheckboxField, SubmitButton } from '@/components/form';
import { checkedDefault, IDLE_STATE, type AdminAction } from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

/** Delete a draft or archived position nobody has signed, after a confirming tick (SPEC 5.12). */
export function PolicyDeleteForm({
  action,
  positionId,
  title,
}: {
  action: AdminAction;
  positionId: string;
  title: string;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  return (
    <form action={formAction} className="vcn-form" aria-label={`Delete ${title}`}>
      <input type="hidden" name="id" value={positionId} />
      <CheckboxField
        id="delete-confirm"
        name="confirm"
        label={`Delete ${title} for good`}
        hint="Only a draft or archived position that no organization has signed can be deleted."
        defaultChecked={checkedDefault(state.values, 'confirm', false)}
        error={state.fieldErrors.confirm}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton variant="quiet" pendingLabel="Deleting">
          Delete the position
        </SubmitButton>
      </div>
    </form>
  );
}
