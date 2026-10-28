// Who may sign the Policy Agenda from the Agenda tab (SPEC 5.9): a verified organization whose
// profile is public. can_sign_on (supabase/migrations/20261027000300_rls.sql) checks only verified
// and the role, so the profile check is the app's own. It is the check the position page's Sign on
// action makes (src/app/about/policy/[slug]/actions.ts, isPublicOrganization): an organization the
// IRS no longer lists as active, or one an admin hid or merged, would add to the sign-on count
// without being listed. Pure: the Agenda page and its action share it.

import { profileVisibility, type VisibilityFields } from './visibility';

/** The organizations columns the rule reads. */
export const SIGN_ON_ORGANIZATION_COLUMNS = 'verified, irs_status, admin_hidden';

export interface SignOnFields extends VisibilityFields {
  verified: boolean | null;
}

/** The position page's sentences, word for word, so both Sign on paths refuse alike. */
export const SIGN_ON_NOT_VERIFIED_MESSAGE =
  'Only verified organizations can sign. Claim your profile to sign on.';
export const SIGN_ON_NOT_PUBLIC_MESSAGE =
  "Your organization's profile is not public, so it cannot sign this position.";

export type SignOnEligibility = 'eligible' | 'not_verified' | 'not_public';

/** Verified comes first: an unverified organization is told to claim, whatever its visibility. */
export function signOnEligibility(organization: SignOnFields): SignOnEligibility {
  if (organization.verified !== true) return 'not_verified';
  return profileVisibility(organization) === 'public' ? 'eligible' : 'not_public';
}

/** Why the organization may not sign, in the position page's words, or null when it may. */
export function signOnRefusal(organization: SignOnFields): string | null {
  switch (signOnEligibility(organization)) {
    case 'not_verified':
      return SIGN_ON_NOT_VERIFIED_MESSAGE;
    case 'not_public':
      return SIGN_ON_NOT_PUBLIC_MESSAGE;
    default:
      return null;
  }
}
