'use client';

import { useActionState } from 'react';

import { claimByDomain } from '@/app/claim/[slug]/actions';
import { FormMessage, Notice, SubmitButton } from '@/components/form';
import { INITIAL_CLAIM_FORM_STATE } from '@/lib/claims/form-state';

export interface DomainClaimFormProps {
  slug: string;
  /** The matching registrable domain, such as example.org. */
  domain: string;
  /** Someone else holds the profile: the click asks for a review instead of approving. */
  dispute: boolean;
}

/** Path 1 (SPEC 5.10): one click. The server checks the match again before approving. */
export function DomainClaimForm({ slug, domain, dispute }: DomainClaimFormProps) {
  const [state, formAction] = useActionState(claimByDomain, INITIAL_CLAIM_FORM_STATE);

  if (state.status === 'pending') {
    return (
      <Notice tone="pacific" title="Your claim is with us.">
        <p>We will email you when it is decided.</p>
      </Notice>
    );
  }

  return (
    <form action={formAction} className="vcn-form">
      {state.status === 'error' ? <FormMessage error={state.message} /> : null}
      <input type="hidden" name="slug" value={slug} />
      <div className="vcn-form-actions">
        <SubmitButton variant={dispute ? 'secondary' : 'primary'} pendingLabel="Checking">
          {dispute ? `Ask for review with my ${domain} address` : `Claim with my ${domain} address`}
        </SubmitButton>
      </div>
    </form>
  );
}
