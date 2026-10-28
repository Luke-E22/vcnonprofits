// What POST /api/match says back. Kept out of route.ts, which may export only route fields.

/** Twelve answers fit in well under a kilobyte; a body this large is not a quiz. */
export const MAX_BODY_LENGTH = 8 * 1024;

export const INVALID_ANSWERS_MESSAGE =
  'Your answers did not come through complete. Go back, answer every question and try again.';

export const RATE_LIMITED_MESSAGE =
  'You have taken the quiz many times in the last minute. Wait a minute and try again.';

export const MATCH_FAILED_MESSAGE =
  'We could not find your matches just now. Try again in a minute.';
