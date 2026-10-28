'use client';

// "Email me my matches" (SPEC 5.2, 8.3, 12): the one place a donor's email is collected. The
// server action is passed in by the results page, which keeps this component free of server code.

import { useActionState, useEffect } from 'react';

import { Notice, SubmitButton, TextField } from '@/components/form';

import { EMAIL_MATCHES_INITIAL_STATE, type EmailMatchesState } from './email-state';

export type EmailMatchesAction = (
  previous: EmailMatchesState,
  formData: FormData,
) => Promise<EmailMatchesState>;

export interface EmailMatchesFormProps {
  resultId: string;
  action: EmailMatchesAction;
}

const FIELD_ID = 'match-email';
const NOTE_ID = 'match-email-note';

/**
 * Put focus on the field after an invalid submit, so assistive tech reads its label, its invalid
 * state and the error text it describes. When focus is already there (Enter pressed in the field),
 * it is taken off and put back so the field is announced again.
 */
function focusInvalidField() {
  const field = document.getElementById(FIELD_ID);
  if (!(field instanceof HTMLInputElement)) return;
  if (document.activeElement === field) field.blur();
  field.focus();
}

export function EmailMatchesForm({ resultId, action }: EmailMatchesFormProps) {
  const [state, formAction] = useActionState(action, EMAIL_MATCHES_INITIAL_STATE);

  // Each submit returns a new state object, so a second invalid submit moves focus again.
  useEffect(() => {
    if (state.status === 'invalid') focusInvalidField();
  }, [state]);

  return (
    <form action={formAction} noValidate className="vcn-form">
      <input type="hidden" name="resultId" value={resultId} />
      <div className="flex flex-col gap-space-2">
        <TextField
          id={FIELD_ID}
          name="email"
          type="email"
          label="Email me my matches"
          autoComplete="email"
          inputMode="email"
          spellCheck={false}
          required
          defaultValue={state.email}
          error={state.status === 'invalid' ? state.message : null}
          aria-describedby={NOTE_ID}
        />
        <p id={NOTE_ID} className="t-caption text-ink-muted">
          This is the only place we ask for your email, and only to send these matches. We use it
          for nothing else.
        </p>
      </div>
      <div>
        <SubmitButton pendingLabel="Sending">Send my matches</SubmitButton>
      </div>
      {state.status === 'sent' && state.message ? (
        <Notice tone="kelp" title={state.message} />
      ) : null}
      {state.status === 'error' && state.message ? (
        <Notice tone="alert" title={state.message} />
      ) : null}
      {state.status === 'not_sent' && state.message ? (
        <Notice tone="pacific" title={state.message}>
          {state.detail ? <p>{state.detail}</p> : null}
        </Notice>
      ) : null}
    </form>
  );
}
