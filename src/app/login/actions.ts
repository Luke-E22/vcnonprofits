'use server';

// Magic link sign-in (SPEC 3 /login, 5.10). The request client asks Supabase Auth to email a
// link; with @supabase/ssr that is the PKCE flow, so the code verifier is written to a cookie
// here and /auth/callback exchanges the code for a session in the same browser.

import { z } from 'zod';

import { nextPathOrNull } from '@/app/auth/next-path';
import { site } from '@/config/site';
import { createClient } from '@/lib/supabase/server';

import { LOGIN_COPY, type LoginState } from './state';

const emailSchema = z
  .string()
  .trim()
  .min(1, LOGIN_COPY.emailMissing)
  .max(254, LOGIN_COPY.emailInvalid)
  .pipe(z.email(LOGIN_COPY.emailInvalid));

/**
 * The link in the email: /auth/callback on the site's own origin, carrying the destination when a
 * page asked for one. Without it the callback sends the person where their role belongs.
 */
function callbackUrl(next: string | null): string {
  const url = new URL('/auth/callback', site.url);
  if (next) url.searchParams.set('next', next);
  return url.toString();
}

function sendErrorMessage(error: { status?: number; code?: string }): string {
  if (
    error.status === 429 ||
    error.code === 'over_email_send_rate_limit' ||
    error.code === 'over_request_rate_limit'
  ) {
    return LOGIN_COPY.rateLimited;
  }
  return LOGIN_COPY.sendFailed;
}

export async function requestMagicLink(
  _previous: LoginState,
  formData: FormData,
): Promise<LoginState> {
  const raw = formData.get('email');
  const typed = typeof raw === 'string' ? raw.trim() : '';
  const parsed = emailSchema.safeParse(typed);
  if (!parsed.success) {
    return {
      status: 'error',
      message: null,
      fieldError: parsed.error.issues[0]?.message ?? LOGIN_COPY.emailInvalid,
      email: typed,
    };
  }
  const email = parsed.data;
  const next = nextPathOrNull(formData.get('next'));

  const supabase = await createClient();
  if (!supabase) {
    return { status: 'error', message: LOGIN_COPY.notSetUp, fieldError: null, email };
  }

  try {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: callbackUrl(next) },
    });
    if (error) {
      return { status: 'error', message: sendErrorMessage(error), fieldError: null, email };
    }
  } catch {
    return { status: 'error', message: LOGIN_COPY.sendFailed, fieldError: null, email };
  }

  return { status: 'sent', email };
}
