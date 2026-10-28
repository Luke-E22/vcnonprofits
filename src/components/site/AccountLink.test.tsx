import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const configured = vi.hoisted(() => vi.fn(() => true));
vi.mock('@/lib/supabase/env', () => ({ isSupabaseConfigured: configured }));

type Claims = { data: { claims: { sub?: string } } | null; error: unknown };
const getClaims = vi.hoisted(() =>
  vi.fn(async (): Promise<Claims> => ({ data: null, error: null })),
);
const profileRow = vi.hoisted(() => ({
  value: null as { role: string; org_id: string | null } | null,
}));
const createClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }));

import { AccountLink, accountItems } from './AccountLink';

function fakeClient() {
  return {
    auth: { getClaims },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({ data: profileRow.value, error: null }),
        }),
      }),
    }),
  };
}

async function renderLink() {
  const element = await AccountLink();
  return render(<>{element}</>);
}

beforeEach(() => {
  configured.mockReturnValue(true);
  createClientMock.mockReset();
  createClientMock.mockResolvedValue(fakeClient());
  getClaims.mockResolvedValue({ data: null, error: null });
  profileRow.value = null;
});

afterEach(() => cleanup());

describe('AccountLink', () => {
  it('renders nothing when Supabase is not configured', async () => {
    configured.mockReturnValue(false);
    const { container } = await renderLink();
    expect(container).toBeEmptyDOMElement();
    expect(createClientMock).not.toHaveBeenCalled();
  });

  it('links to /login when signed out', async () => {
    await renderLink();
    const nav = screen.getByRole('navigation', { name: 'Account' });
    expect(nav).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
  });

  it('links a member to the dashboard and offers Sign out', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    profileRow.value = { role: 'member', org_id: 'org-1' };
    await renderLink();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toHaveAttribute('href', '/dashboard');
    expect(screen.queryByRole('link', { name: 'Admin' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
    const signOut = screen.getByRole('button', { name: 'Sign out' });
    expect(signOut).toHaveAttribute('type', 'submit');
    const form = signOut.closest('form');
    expect(form).toHaveAttribute('action', '/auth/signout');
    expect(form).toHaveAttribute('method', 'post');
  });

  it('gives a signed-in donor Sign out, not a dashboard that would send them home', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    profileRow.value = { role: 'donor', org_id: null };
    await renderLink();
    expect(screen.queryByRole('link', { name: 'Dashboard' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('adds Admin for an admin', async () => {
    getClaims.mockResolvedValue({ data: { claims: { sub: 'user-1' } }, error: null });
    profileRow.value = { role: 'admin', org_id: 'org-1' };
    await renderLink();
    expect(screen.getByRole('link', { name: 'Dashboard' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Admin' })).toHaveAttribute('href', '/admin');
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
  });

  it('treats an unreadable session as signed out', async () => {
    getClaims.mockRejectedValue(new Error('network'));
    await renderLink();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('builds the items from the session', () => {
    const signOut = { kind: 'signout', label: 'Sign out' };
    expect(accountItems({ signedIn: false, role: null, orgId: null })).toEqual([
      { kind: 'link', label: 'Sign in', href: '/login' },
    ]);
    expect(accountItems({ signedIn: true, role: 'donor', orgId: null })).toEqual([signOut]);
    expect(accountItems({ signedIn: true, role: null, orgId: null })).toEqual([signOut]);
    expect(accountItems({ signedIn: true, role: 'member', orgId: 'org-1' })).toEqual([
      { kind: 'link', label: 'Dashboard', href: '/dashboard' },
      signOut,
    ]);
    // An admin who manages no organization has no dashboard to open.
    expect(accountItems({ signedIn: true, role: 'admin', orgId: null })).toEqual([
      { kind: 'link', label: 'Admin', href: '/admin' },
      signOut,
    ]);
  });
});
