'use client';

import { useActionState, type ReactNode } from 'react';
import { Notice } from '@/components/form';
import { IDLE_STATE, type AdminAction, type AdminActionState } from '@/lib/admin/action-state';

/**
 * The outcome of an admin action in text: an alert Notice for an error, kelp for success. With
 * showSuccess false a plain success says nothing, but a success that carries details still shows,
 * since the details say something the row itself cannot.
 */
export function ActionMessage({
  state,
  showSuccess = true,
}: {
  state: AdminActionState;
  showSuccess?: boolean;
}) {
  if (state.status === 'idle' || !state.message) return null;
  if (state.status === 'ok' && !showSuccess && state.details.length === 0) return null;
  const details =
    state.details.length > 0 ? (
      <ul className="list-disc pl-space-5">
        {state.details.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    ) : null;
  return (
    <Notice tone={state.status === 'error' ? 'alert' : 'kelp'} title={state.message}>
      {details}
    </Notice>
  );
}

/**
 * A form bound to an admin server action. The fields and buttons are the children; the action's
 * message shows under them. Row actions pass showSuccess={false} so a table only speaks up when
 * something went wrong, or when a success comes with details, since the row itself shows the
 * change. A row form whose message should outlive the page refresh its action triggers keeps the
 * same key when the row changes.
 */
export interface AdminActionFormProps {
  action: AdminAction;
  children: ReactNode;
  className?: string;
  showSuccess?: boolean;
  'aria-label'?: string;
}

export function AdminActionForm({
  action,
  children,
  className,
  showSuccess = true,
  'aria-label': ariaLabel,
}: AdminActionFormProps) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  return (
    <form action={formAction} className={className} aria-label={ariaLabel}>
      {children}
      <ActionMessage state={state} showSuccess={showSuccess} />
    </form>
  );
}
