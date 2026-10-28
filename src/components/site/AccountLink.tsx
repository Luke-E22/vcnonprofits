import type { AccountSession } from '@/app/auth/account';
import { Button } from '@/components/ui';
import { isSupabaseConfigured } from '@/lib/supabase/env';

export type AccountItem =
  | { kind: 'link'; label: string; href: string }
  /** A form that posts to /auth/signout, so a link or a prefetch never signs anyone out. */
  | { kind: 'signout'; label: string };

const SIGN_OUT: AccountItem = { kind: 'signout', label: 'Sign out' };

/**
 * The account items for a session: Sign in when signed out. Signed in: Dashboard only for
 * someone who manages an organization (the dashboard sends anyone else home), Admin for an admin,
 * and Sign out for everyone.
 */
export function accountItems(session: AccountSession): AccountItem[] {
  if (!session.signedIn) return [{ kind: 'link', label: 'Sign in', href: '/login' }];
  const items: AccountItem[] = [];
  const manages = Boolean(session.orgId) && (session.role === 'member' || session.role === 'admin');
  if (manages) items.push({ kind: 'link', label: 'Dashboard', href: '/dashboard' });
  if (session.role === 'admin') items.push({ kind: 'link', label: 'Admin', href: '/admin' });
  items.push(SIGN_OUT);
  return items;
}

/**
 * The end of the header navigation: where you sign in, or your dashboard and Sign out once you
 * have. Renders nothing when Supabase is not configured (preview), since there is nothing to sign
 * in to. Under 768px it moves ahead of the Menu button so it stays on the header's first row.
 */
export async function AccountLink() {
  if (!isSupabaseConfigured()) return null;
  // Loaded on render, not on import: the site barrel (and so this file) is imported by client
  // components and by tests that never render the header, and the session reader pulls in the
  // server-only Supabase client.
  const { readAccountSession } = await import('@/app/auth/account');
  const session = await readAccountSession();
  if (!session) return null;

  return (
    <nav aria-label="Account" className="max-md:-order-1">
      <ul className="flex flex-wrap items-center gap-space-1">
        {accountItems(session).map((item) =>
          item.kind === 'link' ? (
            <li key={item.href}>
              <Button href={item.href} variant="quiet">
                {item.label}
              </Button>
            </li>
          ) : (
            <li key="signout">
              <form action="/auth/signout" method="post">
                <Button type="submit" variant="quiet">
                  {item.label}
                </Button>
              </form>
            </li>
          ),
        )}
      </ul>
    </nav>
  );
}
