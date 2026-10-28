'use client';

// The Featured waitlist (SPEC 8.1): when the per-cause cap is reached for the chosen
// organization, the add-on collects an email for the full cause instead of selling a place.

import { useActionState } from 'react';

import { joinFeaturedWaitlist } from '@/app/join/actions';
import { FormMessage, SelectField, SubmitButton, TextField } from '@/components/form';
import { CAUSE_AREAS } from '@/data/cause-areas';

import { INITIAL_WAITLIST_STATE, type WaitlistCause } from './types';

export interface FeaturedWaitlistFormProps {
  orgId: string | null;
  /** The full cause areas. One is sent as is; more than one asks which. */
  causes: readonly WaitlistCause[];
  idPrefix?: string;
}

export function FeaturedWaitlistForm({
  orgId,
  causes,
  idPrefix = 'featured-waitlist',
}: FeaturedWaitlistFormProps) {
  const [state, formAction] = useActionState(joinFeaturedWaitlist, INITIAL_WAITLIST_STATE);

  if (state.status === 'success') return <FormMessage success={state.message} />;

  const failed = state.status === 'error' ? state : null;
  // An organization with no cause area listed chooses from all ten.
  const choices: readonly WaitlistCause[] = causes.length > 0 ? causes : CAUSE_AREAS;
  const only = choices.length === 1 ? choices[0] : null;
  // React resets a form after its action runs, so the submitted values come back as defaults and
  // the select remounts on a new value to take its default again.
  const email = failed?.values.email ?? '';
  const cause = failed?.values.cause ?? '';

  return (
    <form action={formAction} className="vcn-form" noValidate>
      {failed?.message ? <FormMessage error={failed.message} /> : null}
      <input type="hidden" name="orgId" value={orgId ?? ''} />
      {only ? (
        <input type="hidden" name="cause" value={only.key} />
      ) : (
        <SelectField
          key={cause}
          id={`${idPrefix}-cause`}
          name="cause"
          label="Cause area"
          placeholder="Choose a cause area"
          options={choices.map((item) => ({ value: item.key, label: item.label }))}
          defaultValue={cause}
          required
          error={failed?.causeError}
        />
      )}
      <TextField
        id={`${idPrefix}-email`}
        name="email"
        type="email"
        label="Email"
        autoComplete="email"
        defaultValue={email}
        required
        error={failed?.emailError}
      />
      <div className="vcn-form-actions">
        <SubmitButton variant="secondary" pendingLabel="Joining the waitlist">
          Join the waitlist
        </SubmitButton>
      </div>
    </form>
  );
}
