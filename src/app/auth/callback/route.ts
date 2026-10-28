// GET /auth/callback: where the magic link lands with the default Supabase email template
// ({{ .ConfirmationURL }} and the PKCE flow). Exchanges the one-time code for a session, which
// @supabase/ssr writes to the cookies, then sends the person on to the page they came from, or
// to the place their role belongs when no page asked (src/app/auth/next-path.ts).

import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

import { destinationAfterSignIn } from '../after-sign-in';
import { loginHref, nextPathOrNull } from '../next-path';

/** The reserved query parameter Supabase uses to name a PKCE flow when several are in flight. */
const FLOW_ID_PARAM = 'sb_flow_id';

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // The page that asked for the sign-in, if any; without one the person's role decides.
  const next = nextPathOrNull(url.searchParams.get('next'));
  const code = url.searchParams.get('code');
  const failed = () => NextResponse.redirect(new URL(loginHref(next, 'link'), url.origin));

  // An expired or reused link comes back with error and error_description instead of a code.
  if (!code) return failed();

  const supabase = await createClient();
  if (!supabase) return failed();

  const flowId = url.searchParams.get(FLOW_ID_PARAM);
  try {
    const { error } = await supabase.auth.exchangeCodeForSession(
      code,
      flowId ? { flowId } : undefined,
    );
    if (error) return failed();
  } catch {
    return failed();
  }

  return NextResponse.redirect(new URL(await destinationAfterSignIn(supabase, next), url.origin));
}
