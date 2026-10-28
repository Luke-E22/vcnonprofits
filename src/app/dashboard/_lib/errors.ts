// Postgres and PostgREST errors from the request client, as the sentences a member reads. Row level
// security and the guard triggers answer 42501; a unique index answers 23505.

export interface DatabaseError {
  code?: string | null;
  message: string;
}

export const SAVE_FAILED_MESSAGE = 'Your change was not saved. Try again in a minute.';

/** Refused by a policy or a guard trigger. */
export function isPermissionError(error: DatabaseError | null | undefined): boolean {
  if (!error) return false;
  return error.code === '42501' || /row-level security|permission denied/i.test(error.message);
}

export function isUniqueViolation(error: DatabaseError | null | undefined): boolean {
  return error?.code === '23505';
}

export function isForeignKeyViolation(error: DatabaseError | null | undefined): boolean {
  return error?.code === '23503';
}

/** The news_items_guard_member_quota trigger's refusal. */
export function isQuotaError(error: DatabaseError | null | undefined): boolean {
  return Boolean(error) && /posts for the membership year/i.test(error?.message ?? '');
}

/** The guard trigger's refusal when a membership is missing entirely. */
export function isMissingMembershipError(error: DatabaseError | null | undefined): boolean {
  return Boolean(error) && /requires a membership/i.test(error?.message ?? '');
}
