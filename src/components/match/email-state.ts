// The state the "Email me my matches" form and its server action share. Pure data, safe on both
// sides of the client boundary.

export type EmailMatchesStatus = 'idle' | 'sent' | 'invalid' | 'not_sent' | 'error';

export interface EmailMatchesState {
  status: EmailMatchesStatus;
  /** The sentence the form shows: the field error, the notice title or nothing. */
  message: string | null;
  /** A second sentence for the not_sent notice. */
  detail: string | null;
  /** What the donor typed, so the field keeps it after the form resets. */
  email: string;
}

export const EMAIL_MATCHES_INITIAL_STATE: EmailMatchesState = {
  status: 'idle',
  message: null,
  detail: null,
  email: '',
};

export const EMAIL_SENT_MESSAGE = 'Sent. Check your inbox.';
export const EMAIL_INVALID_MESSAGE = 'Enter an email address, like name@example.com.';
export const EMAIL_FAILED_MESSAGE = 'We could not send your matches. Try again in a minute.';
export const EMAIL_RATE_LIMITED_MESSAGE =
  'You have asked for several emails in the last few minutes. Wait ten minutes and try again.';
export const EMAIL_MISSING_RESULT_MESSAGE =
  'We could not find these results any more. Retake the quiz to get new matches.';
export const EMAIL_NOT_SET_UP_MESSAGE = 'Email is not set up on this site yet.';
