// GET /auth/confirm: the other email template style Supabase documents for server-side auth, a
// link that carries the token hash itself:
//   {{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email
// It needs no code verifier cookie, so the link also works when it is opened in a different
// browser from the one that asked for it. verifyOtp writes the session cookies. With no next the
// person lands where their role belongs (src/app/auth/next-path.ts).

import type { EmailOtpType } from '@supabase/supabase-js';
import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

import { destinationAfterSignIn } from '../after-sign-in';
import { loginHref, nextPathOrNull } from '../next-path';

/** The email OTP types a link may carry. Password recovery is left out: the site has none. */
const EMAIL_LINK_TYPES = ['email', 'magiclink', 'signup', 'invite', 'email_change'] as const;

function isEmailLinkType(value: string | null): value is EmailOtpType {
  return value !== null && (EMAIL_LINK_TYPES as readonly string[]).includes(value);
}

export async function GET(request: Request): Promise<Response> {
  const url = new URL(request.url);
  // The page that asked for the sign-in, if any; without one the person's role decides.
  const next = nextPathOrNull(url.searchParams.get('next'));
  const tokenHash = url.searchParams.get('token_hash');
  const type = url.searchParams.get('type');
  const failed = () => NextResponse.redirect(new URL(loginHref(next, 'link'), url.origin));

  if (!tokenHash || !isEmailLinkType(type)) return failed();

  const supabase = await createClient();
  if (!supabase) return failed();

  try {
    const { error } = await supabase.auth.verifyOtp({ type, token_hash: tokenHash });
    if (error) return failed();
  } catch {
    return failed();
  }

  return NextResponse.redirect(new URL(await destinationAfterSignIn(supabase, next), url.origin));
}
