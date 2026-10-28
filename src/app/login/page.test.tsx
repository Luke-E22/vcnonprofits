import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const configured = vi.hoisted(() => vi.fn(() => false));
vi.mock('@/lib/supabase/env', () => ({ isSupabaseConfigured: configured }));

const getUser = vi.hoisted(() => vi.fn(async (): Promise<{ id: string } | null> => null));
const getProfile = vi.hoisted(() =>
  vi.fn(async (): Promise<{ role: string; org_id: string | null } | null> => null),
);
vi.mock('@/lib/auth/session', () => ({ getUser, getProfile }));

vi.mock('./actions', () => ({ requestMagicLink: vi.fn() }));
vi.mock('next/navigation', () => ({
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

import LoginPage, { metadata } from './page';
import { LOGIN_COPY } from './state';

async function renderPage(params: Record<string, string> = {}) {
  return render(await LoginPage({ searchParams: Promise.resolve(params) }));
}

beforeEach(() => {
  configured.mockReturnValue(false);
  getUser.mockResolvedValue(null);
  getProfile.mockResolvedValue(null);
});

afterEach(() => cleanup());

describe('/login', () => {
  it('says sign-in is not set up on a preview and shows no form', async () => {
    await renderPage();
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Sign in');
    expect(screen.getByText(LOGIN_COPY.lead)).toBeInTheDocument();
    expect(screen.getByText(LOGIN_COPY.notSetUp)).toBeInTheDocument();
    expect(screen.queryByRole('textbox')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('shows one labeled email field, the hidden next and the button', async () => {
    configured.mockReturnValue(true);
    await renderPage({ next: '/claim/ventura-food-share-ventura' });
    const email = screen.getByLabelText('Email');
    expect(email).toHaveAttribute('type', 'email');
    expect(email).toHaveAttribute('autocomplete', 'email');
    expect(document.querySelector('input[type="hidden"][name="next"]')).toHaveValue(
      '/claim/ventura-food-share-ventura',
    );
    expect(screen.getByRole('button', { name: 'Email me a link' })).toBeInTheDocument();
  });

  it('drops a next that leaves the site', async () => {
    configured.mockReturnValue(true);
    await renderPage({ next: '//evil.example' });
    expect(document.querySelector('input[name="next"]')).toBeNull();
  });

  it('explains a link that did not work', async () => {
    configured.mockReturnValue(true);
    await renderPage({ error: 'link' });
    expect(screen.getByRole('alert')).toHaveTextContent(LOGIN_COPY.linkFailedTitle);
  });

  it('sends a signed-in person on to next, or where their role belongs', async () => {
    configured.mockReturnValue(true);
    getUser.mockResolvedValue({ id: 'user-1' });
    await expect(renderPage({ next: '/claim/x' })).rejects.toThrow('NEXT_REDIRECT:/claim/x');
    getProfile.mockResolvedValue({ role: 'member', org_id: 'org-1' });
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT:/dashboard');
    getProfile.mockResolvedValue({ role: 'donor', org_id: null });
    await expect(renderPage()).rejects.toThrow('NEXT_REDIRECT:/claim');
  });

  it('is noindex', () => {
    expect(metadata.title).toBe('Sign in');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
