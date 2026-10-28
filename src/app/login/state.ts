// The sign-in form's state, shared by the server action and the form. Kept out of actions.ts,
// which may export only async functions.

export type LoginState =
  | { status: 'idle' }
  | { status: 'sent'; email: string }
  | {
      status: 'error';
      /** Shown in an alert Notice above the form. Null when the problem is the field itself. */
      message: string | null;
      /** Shown under the Email field. */
      fieldError: string | null;
      email: string;
    };

export const INITIAL_LOGIN_STATE: LoginState = { status: 'idle' };

export const LOGIN_COPY = {
  title: 'Sign in',
  lead: 'We will email you a link. No password.',
  notSetUp: 'Sign-in is not set up on this preview.',
  sentTitle: 'Check your email for a sign-in link.',
  sentBody: 'It works once and expires soon. You can close this tab.',
  linkFailedTitle: 'That sign-in link did not work.',
  linkFailedBody: 'Links work once and expire. Ask for a new one below.',
  emailMissing: 'Enter your email address.',
  emailInvalid: 'Enter an email address like name@example.org.',
  rateLimited: 'You asked for a link a moment ago. Wait a little, then try again.',
  sendFailed: 'We could not send a sign-in link just now. Try again in a minute.',
} as const;
