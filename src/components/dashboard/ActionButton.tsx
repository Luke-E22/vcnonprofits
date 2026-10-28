'use client';

import { useActionState } from 'react';

import { IDLE_STATE, type ActionState } from '@/app/dashboard/_lib/state';
import { SubmitButton } from '@/components/form';

import type { DashboardAction } from './useDashboardAction';

/**
 * One button that runs one server action, for the rows of a list: hide, unhide, publish or delete
 * a story, sign on or withdraw, resume or remove a feed, open billing. The action's refusal shows
 * under the button in words. `context` names the row for screen readers, so ten "Hide" buttons
 * are told apart.
 */
export interface ActionButtonProps {
  action: DashboardAction;
  /** Hidden inputs, such as the story id. Never an organization id: actions read that themselves. */
  fields?: Record<string, string>;
  label: string;
  pendingLabel: string;
  context?: string;
  variant?: 'primary' | 'secondary' | 'quiet';
  /** Show the success sentence too, for actions whose result is not visible in the list. */
  showSuccess?: boolean;
}

export function ActionButton({
  action,
  fields = {},
  label,
  pendingLabel,
  context,
  variant = 'quiet',
  showSuccess = false,
}: ActionButtonProps) {
  const [state, formAction] = useActionState<ActionState, FormData>(action, IDLE_STATE);
  return (
    <form action={formAction} className="flex flex-col items-start gap-space-1">
      {Object.entries(fields).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}
      <SubmitButton variant={variant} pendingLabel={pendingLabel}>
        {label}
        {context ? <span className="sr-only">: {context}</span> : null}
      </SubmitButton>
      {state.status === 'error' && state.message ? (
        <p role="alert" className="t-body-sm text-alert">
          {state.message}
        </p>
      ) : null}
      {showSuccess && state.status === 'success' && state.message ? (
        <p role="status" className="t-body-sm text-kelp">
          {state.message}
        </p>
      ) : null}
    </form>
  );
}
