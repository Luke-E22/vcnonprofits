// The gate and the response shape both export routes share (SPEC 5.12). requireAdmin redirects a
// signed-out person to /login and anyone else to /; a profile that is somehow not an admin gets a
// 403. In preview mode, with no Supabase project at all, the route answers 200 with the same plain
// notice the admin pages show, as every admin page does there; a configured project that lacks the
// service role key is a fault on the server and gets a 503.

import 'server-only';

import { requireAdmin } from '@/lib/auth/session';
import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';

import { NOT_CONFIGURED_TITLE } from './action-state';

export type ExportGate =
  { ok: true; admin: AdminSupabaseClient } | { ok: false; response: Response };

function plain(status: number, text: string): Response {
  return new Response(`${text}\n`, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function exportGate(): Promise<ExportGate> {
  const profile = await requireAdmin('/admin/exports');
  if (!profile) {
    return {
      ok: false,
      response: plain(
        200,
        `${NOT_CONFIGURED_TITLE} The export runs once Supabase is set up and you sign in as an admin.`,
      ),
    };
  }
  if (profile.role !== 'admin')
    return { ok: false, response: plain(403, 'Exports are for admins only.') };
  const admin = createAdminClient();
  if (!admin) {
    return {
      ok: false,
      response: plain(503, 'Exports need SUPABASE_SERVICE_ROLE_KEY on the server.'),
    };
  }
  return { ok: true, admin };
}

export function exportFailed(error: unknown): Response {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[admin export] ${message}`);
  return plain(500, 'The export could not be read from the database. Try again.');
}
