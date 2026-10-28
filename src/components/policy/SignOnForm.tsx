'use client';

import { useActionState } from 'react';

import { FormMessage, SubmitButton } from '@/components/form';

import { SIGN_ON_IDLE, type SignOnAction } from './types';

/** The Sign on button for a verified member, with the outcome in text above it. */
export interface SignOnFormProps {
  slug: string;
  action: SignOnAction;
}

export function SignOnForm({ slug, action }: SignOnFormProps) {
  const [state, formAction] = useActionState(action, SIGN_ON_IDLE);
  return (
    <form action={formAction} className="flex flex-col items-start gap-space-3">
      <input type="hidden" name="slug" value={slug} />
      <FormMessage
        error={state.status === 'error' ? state.message : null}
        success={state.status === 'success' ? state.message : null}
      />
      <SubmitButton pendingLabel="Signing">Sign on</SubmitButton>
    </form>
  );
}
