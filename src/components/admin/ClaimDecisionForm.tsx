'use client';

import { createContext, useActionState, useContext, type ReactNode } from 'react';
import { SubmitButton, TextArea } from '@/components/form';
import {
  IDLE_STATE,
  textDefault,
  type AdminAction,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

interface QueueContext {
  state: AdminActionState;
  formAction: (formData: FormData) => void;
}

const ClaimQueueContext = createContext<QueueContext | null>(null);

/**
 * The claims queue holds the outcome of a decision above the table (SPEC 5.10, 5.12). A decided
 * claim leaves the pending list when the page revalidates, and its row and form go with it, so the
 * message cannot live in the row: this wrapper stays mounted whether or not any claim is left, and
 * every row form submits through its one action state. The page renders it in place of the table
 * and of the empty line alike.
 */
export function ClaimDecisionQueue({
  action,
  children,
}: {
  action: AdminAction;
  children: ReactNode;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  return (
    <ClaimQueueContext.Provider value={{ state, formAction }}>
      <div className="flex flex-col gap-space-4">
        <ActionMessage state={state} />
        {children}
      </div>
    </ClaimQueueContext.Provider>
  );
}

/**
 * Approve or reject one pending claim, with a note the claimant reads on a rejection. When the
 * row says why Approve will be refused (a hidden or merged organization), approveDescribedBy names
 * that line, so the button announces it too.
 */
export function ClaimDecisionForm({
  claimId,
  organizationName,
  approveDescribedBy,
}: {
  claimId: string;
  organizationName: string;
  approveDescribedBy?: string;
}) {
  const queue = useContext(ClaimQueueContext);
  if (!queue) throw new Error('ClaimDecisionForm must sit inside ClaimDecisionQueue.');
  const { state, formAction } = queue;
  // Only the row that was sent gets its note and field error back.
  const mine = state.status === 'error' && state.values?.claim_id?.[0] === claimId;
  const values = mine ? state.values : null;
  return (
    <form action={formAction} className="flex flex-col gap-space-3">
      <input type="hidden" name="claim_id" value={claimId} />
      <input type="hidden" name="organization_name" value={organizationName} />
      <TextArea
        id={`note-${claimId}`}
        name="note"
        label="Note"
        hint="Required to reject: the claimant reads it in the email. Optional to approve."
        rows={3}
        maxLength={1000}
        defaultValue={textDefault(values, 'note', '')}
        error={mine ? state.fieldErrors.note : undefined}
      />
      <div className="flex flex-wrap gap-space-2">
        <SubmitButton
          variant="secondary"
          name="decision"
          value="approve"
          pendingLabel="Saving"
          aria-label={`Approve the claim on ${organizationName}`}
          aria-describedby={approveDescribedBy}
        >
          Approve
        </SubmitButton>
        <SubmitButton
          variant="quiet"
          name="decision"
          value="reject"
          pendingLabel="Saving"
          aria-label={`Reject the claim on ${organizationName}`}
        >
          Reject
        </SubmitButton>
      </div>
    </form>
  );
}
