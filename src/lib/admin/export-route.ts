// The gate and the response shape both export routes share (SPEC 5.12). requireAdmin redirects a
// signed-out person to /login and anyone else to /; a profile that is somehow not an admin gets a
// 403. In preview mode, with no Supabase project at all, the route answers 200 with the same plain
// notice the admin pages show, as every admin page does there; a configured project that lacks the
// service role key is a fault on the server and gets a 503.
//
// The download links on /admin/exports are plain anchors, so the browser asks for the file itself.
// They are not next/link: the client router turns a click on a file into a hard navigation and
// skips a second one to the same URL until the page reloads, which a download never does. Should a
// next/link ever point here anyway, the router's prefetch and navigation requests carry their own
// headers, and each route answers them with an empty 204 before the gate, so a prefetch never
// streams an export.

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

/** The request headers the Next.js client router sends with a prefetch or a navigation. */
const ROUTER_HEADERS = ['rsc', 'next-router-prefetch', 'next-router-segment-prefetch'] as const;

/** A request from the Next.js client router (a Link prefetch or navigation), not the browser. */
export function isRouterRequest(request: Request): boolean {
  return ROUTER_HEADERS.some((name) => request.headers.has(name));
}

/**
 * The empty answer to a router request. Never stored, so no cache hands it to a plain request for
 * the file. (Next adds its own Vary on these headers.)
 */
export function routerRequestResponse(): Response {
  return new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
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
