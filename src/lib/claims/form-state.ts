// The claim forms' state and copy, shared by the server actions and the client forms. Pure, so a
// client component can import it.

export type ClaimFormState =
  | { status: 'idle' }
  /**
   * message goes in an alert Notice, or under the file field when field is 'evidence'. note is
   * the claimant's note, kept for a retry.
   */
  | { status: 'error'; message: string; note?: string | null; field?: 'evidence' }
  /** The claim is waiting for an admin. dispute is true when someone else holds the profile. */
  | { status: 'pending'; dispute: boolean };

export const INITIAL_CLAIM_FORM_STATE: ClaimFormState = { status: 'idle' };

export const CLAIM_COPY = {
  notSetUp: 'Claims are not set up on this preview.',
  signedOut: 'Your session ended. Sign in again to claim this profile.',
  notFound: 'We could not find that organization. Search for it again.',
  hidden:
    'This profile is no longer listed in the Directory, so it cannot be claimed. Search for your organization again.',
  noDomainMatch:
    "Your email address does not match this organization's website. Upload a document instead.",
  autoApproveUnavailable:
    'Automatic approval is not set up on this site yet. Upload a document instead.',
  uploadMissing: 'We could not find your upload. Choose the file again.',
  uploadFailed: 'The upload did not go through. Check your connection and try again.',
  saveFailed: 'We could not save your claim. Try again in a minute.',
  otherOrg:
    "Your account already manages another organization's profile. Sign in with a different email address to claim this one.",
  owner: 'You already manage this profile.',
  superseded:
    'This profile is now managed by someone else. Reply to your approval email to ask why.',
} as const;
