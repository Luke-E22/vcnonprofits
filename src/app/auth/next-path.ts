// Where a person goes after signing in. Only a same-site path is accepted, so a crafted link
// cannot send someone off the site once they are signed in: it must start with one slash, never
// two, and carry no backslash or control character (browsers read "/\evil.example" as a host).
//
// When no page asked for the person (a plain /login), where they land depends on who they are:
// the dashboard requires a member with an organization (requireMember sends anyone else home), so
// it is only the default for them. Pure, so the header, the routes and the tests share it.

const MAX_LENGTH = 512;

/** True when value is a path on this site that is safe to redirect to. */
export function isSafeNextPath(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  if (value.length === 0 || value.length > MAX_LENGTH) return false;
  if (!value.startsWith('/') || value.startsWith('//')) return false;
  if (value.includes('\\')) return false;
  if (/[\u0000-\u001f\u007f]/.test(value)) return false;
  // Resolve it the way a browser would; it must stay on the same origin.
  try {
    const base = 'https://vcnonprofits.invalid';
    return new URL(value, base).origin === base;
  } catch {
    return false;
  }
}

/** value when it is a safe same-site path, else null: no destination was asked for. */
export function nextPathOrNull(value: unknown): string | null {
  return isSafeNextPath(value) ? value : null;
}

/** The profile fields that decide where a signed-in person lands. */
export interface SignInProfile {
  role: string | null;
  org_id: string | null;
}

/**
 * Where a signed-in person lands when no page asked for them: their dashboard when they manage
 * an organization, the admin for an admin who does not, and the claim search for everyone else,
 * since claiming a profile is what an account is for.
 */
export function homeAfterSignIn(profile: SignInProfile | null): string {
  const role = profile?.role ?? null;
  if (profile?.org_id && (role === 'member' || role === 'admin')) return '/dashboard';
  if (role === 'admin') return '/admin';
  return '/claim';
}

/** /login with the destination kept, for a sign-in prompt or a failed link. */
export function loginHref(next: string | null, error?: 'link'): string {
  const params = new URLSearchParams();
  if (error) params.set('error', error);
  if (isSafeNextPath(next)) params.set('next', next);
  const query = params.toString();
  return query ? `/login?${query}` : '/login';
}
