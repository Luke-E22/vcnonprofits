// The gate every admin page, server action and export route passes through (SPEC 5.12). It runs
// requireAdmin first, which redirects a signed-out person to /login and anyone who is not an admin
// to /, and only then hands out the service role client. Admin reads and writes all go through
// that client in server code; no admin screen fetches data from the browser.

import 'server-only';

import { requireAdmin } from '@/lib/auth/session';
import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';
import type { Profile } from '@/lib/supabase/types';

import {
  actionError,
  NO_SERVICE_ROLE_TITLE,
  NOT_CONFIGURED_TITLE,
  type AdminActionState,
} from './action-state';

export type AdminContext =
  | { kind: 'ready'; profile: Profile; admin: AdminSupabaseClient }
  /** Supabase is not configured: preview mode on a laptop. */
  | { kind: 'not-configured' }
  /** Supabase is configured, the person is an admin, but SUPABASE_SERVICE_ROLE_KEY is missing. */
  | { kind: 'no-service-role' };

/**
 * The admin and the service role client, after requireAdmin has passed. `path` is where a
 * signed-out admin returns after signing in.
 */
export async function getAdminContext(path: string): Promise<AdminContext> {
  const profile = await requireAdmin(path);
  if (!profile) return { kind: 'not-configured' };
  // requireAdmin redirects anyone else; this keeps a mocked or changed helper from opening the door.
  if (profile.role !== 'admin') return { kind: 'not-configured' };
  const admin = createAdminClient();
  if (!admin) return { kind: 'no-service-role' };
  return { kind: 'ready', profile, admin };
}

/** The form state for an action that cannot run because the admin is not set up. */
export function unavailableState(
  context: Exclude<AdminContext, { kind: 'ready' }>,
): AdminActionState {
  return actionError(
    context.kind === 'no-service-role' ? NO_SERVICE_ROLE_TITLE : NOT_CONFIGURED_TITLE,
  );
}
