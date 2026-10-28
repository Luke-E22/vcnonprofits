'use client';

import { useActionState } from 'react';

import { FormMessage, Notice, SubmitButton, TextField } from '@/components/form';

import { requestMagicLink } from './actions';
import { INITIAL_LOGIN_STATE, LOGIN_COPY } from './state';

export interface LoginFormProps {
  /**
   * Where to go after the link is opened, already checked to be a same-site path. Null when no
   * page asked: the callback then picks the place for the person's role.
   */
  next: string | null;
}

/** One field and one button. After a send the confirmation stays above the form for a resend. */
export function LoginForm({ next }: LoginFormProps) {
  const [state, formAction] = useActionState(requestMagicLink, INITIAL_LOGIN_STATE);
  const email = state.status === 'idle' ? '' : state.email;

  return (
    <>
      {state.status === 'sent' ? (
        <Notice tone="kelp" title={LOGIN_COPY.sentTitle}>
          <p>
            We sent it to {state.email}. {LOGIN_COPY.sentBody}
          </p>
        </Notice>
      ) : null}
      {state.status === 'error' ? <FormMessage error={state.message} /> : null}
      <form action={formAction} className="vcn-form" noValidate>
        <TextField
          id="email"
          label="Email"
          type="email"
          autoComplete="email"
          inputMode="email"
          required
          defaultValue={email}
          error={state.status === 'error' ? state.fieldError : null}
        />
        {next ? <input type="hidden" name="next" value={next} /> : null}
        <div className="vcn-form-actions">
          <SubmitButton pendingLabel="Sending">Email me a link</SubmitButton>
        </div>
      </form>
    </>
  );
}
