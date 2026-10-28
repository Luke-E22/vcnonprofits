// POST /auth/signout: ends the session and goes home. A form posts here (the Sign out button in
// the header's account links and on the claim page), so a link or a prefetch can never sign
// anyone out. 303 turns the redirect into a GET of the home page.
//
// A route handler does not get the origin check Next gives server actions, so it makes its own:
// a post from another site (a page that auto-submits a form here) is refused and nobody is signed
// out. The browser's Sec-Fetch-Site header is read first: cross-site, or same-site (a sibling
// subdomain), is refused whatever the Origin says. Then an Origin must name this host. A request
// with neither header is a same-site form in an older browser or a script, and goes through.

import { NextResponse } from 'next/server';

import { createClient } from '@/lib/supabase/server';

/** The host this request was sent to, as the browser saw it (Vercel sets x-forwarded-host). */
function requestHost(request: Request): string {
  const forwarded = request.headers.get('x-forwarded-host')?.split(',')[0]?.trim();
  return forwarded || request.headers.get('host') || new URL(request.url).host;
}

/** True when the post came from a page on another site. Route files export only handlers. */
function isCrossSitePost(request: Request): boolean {
  const fetchSite = request.headers.get('sec-fetch-site');
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') return true;
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    return new URL(origin).host !== requestHost(request);
  } catch {
    // "null" (a sandboxed frame or a file) or anything else that is not an origin.
    return true;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (isCrossSitePost(request)) {
    return new NextResponse('Sign out from Ventura County Nonprofits itself.', {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8' },
    });
  }
  const supabase = await createClient();
  if (supabase) {
    try {
      await supabase.auth.signOut();
    } catch {
      // Auth unreachable: the person still goes home, and signing out again finishes the job.
    }
  }
  return NextResponse.redirect(new URL('/', request.url), { status: 303 });
}
