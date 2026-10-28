// Next.js 16 proxy (the file that replaced middleware.ts). Its one job is to refresh the
// Supabase session cookie before a page renders, so server components can read a current session
// without being able to write cookies themselves. It does not gate routes: the require helpers in
// src/lib/auth/session.ts do that with a verified user.

import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';

import { getSupabaseEnv, isSupabaseConfigured } from '@/lib/supabase/env';

export async function proxy(request: NextRequest) {
  // Without a project the site runs database-free; pass every request through untouched.
  if (!isSupabaseConfigured()) {
    return NextResponse.next({ request });
  }

  const { url, anonKey } = getSupabaseEnv();
  let response = NextResponse.next({ request });

  const supabase = createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options),
        );
        // A response that sets auth cookies must not be cached by the CDN.
        Object.entries(headers ?? {}).forEach(([key, value]) => response.headers.set(key, value));
      },
    },
  });

  // Verifies the token locally and refreshes it when it has expired, which writes the new cookies
  // through setAll above. Do not add code between the client creation and this call.
  try {
    await supabase.auth.getClaims();
  } catch {
    // Auth unreachable: the page renders signed out rather than failing for everyone.
  }

  return response;
}

export const config = {
  matcher: [
    // Everything except Next.js internals, static files, the webhook and cron routes (which
    // authenticate with a signature or a secret, not a session) and common asset extensions.
    '/((?!_next/static|_next/image|favicon.ico|fonts/|logos/|api/webhooks|api/cron|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|woff2?|txt|xml|json)$).*)',
  ],
};
