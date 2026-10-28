import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ClaimViewer } from '@/lib/claims/state';
import { DISPUTE_NOTE } from '@/lib/claims/validate';
import type { Organization } from '@/lib/supabase/types';

vi.mock('server-only', () => ({}));

const getOrganizationBySlug = vi.hoisted(() => vi.fn<(slug: string) => Promise<unknown>>());
vi.mock('@/lib/data', () => ({ data: { getOrganizationBySlug } }));

const loadClaimViewer = vi.hoisted(() => vi.fn<(orgId: string) => Promise<ClaimViewer>>());
vi.mock('@/lib/claims/viewer', () => ({ loadClaimViewer }));

vi.mock('./actions', () => ({ claimByDomain: vi.fn(), claimByDocument: vi.fn() }));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  redirect: (path: string) => {
    throw new Error(`NEXT_REDIRECT:${path}`);
  },
}));

import ClaimOrganizationPage, { generateMetadata } from './page';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';

const ORG = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'ventura-food-share-ventura',
  name: 'Ventura Food Share',
  ein: '770000001',
  city_normalized: 'Ventura',
  website: 'https://www.venturafoodshare.org',
  claimed_by: null,
  verified: false,
} as unknown as Organization;

function signedIn(
  overrides: Partial<Extract<ClaimViewer, { kind: 'signed_in' }>> = {},
): ClaimViewer {
  return {
    kind: 'signed_in',
    userId: USER,
    email: 'jane@venturafoodshare.org',
    emailConfirmed: true,
    fullName: 'Jane Doe',
    role: 'donor',
    orgId: null,
    claims: [],
    ...overrides,
  };
}

async function renderPage(slug = ORG.slug) {
  const element = await ClaimOrganizationPage({ params: Promise.resolve({ slug }) });
  return render(element);
}

beforeEach(() => {
  getOrganizationBySlug.mockReset();
  getOrganizationBySlug.mockImplementation(async (slug) => (slug === ORG.slug ? ORG : null));
  loadClaimViewer.mockReset();
});

afterEach(() => cleanup());

describe('/claim/[slug]', () => {
  it('is not found for an unknown slug', async () => {
    await expect(renderPage('no-such-org')).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('is not found for a profile an admin hid or merged, whatever the read returns', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, admin_hidden: true, merged_into: OTHER });
    loadClaimViewer.mockResolvedValue({ kind: 'signed_out' });
    await expect(renderPage()).rejects.toThrow('NEXT_NOT_FOUND');
    expect(loadClaimViewer).not.toHaveBeenCalled();
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: ORG.slug }) });
    expect(metadata.title).toBe('Claim a profile');
  });

  it('explains both paths and asks a signed-out person to sign in', async () => {
    loadClaimViewer.mockResolvedValue({ kind: 'signed_out' });
    await renderPage();

    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Ventura Food Share');
    expect(screen.getByText('77-0000001')).toBeInTheDocument();
    expect(
      screen.getByText(/venturafoodshare\.org, the domain of the organization/),
    ).toBeInTheDocument();
    expect(screen.getByText(/IRS determination letter or a board resolution/)).toBeInTheDocument();
    const signIn = screen.getByRole('link', { name: 'Sign in to claim' });
    expect(signIn).toHaveAttribute('href', '/login?next=%2Fclaim%2Fventura-food-share-ventura');
    expect(screen.queryByRole('button', { name: /Claim with my/ })).not.toBeInTheDocument();
  });

  it('says claims are not set up in preview instead of offering a sign-in that goes nowhere', async () => {
    loadClaimViewer.mockResolvedValue({ kind: 'not_configured' });
    await renderPage();
    expect(screen.getByText('Claims are not set up on this preview.')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Sign in to claim' })).not.toBeInTheDocument();
    expect(screen.getByText(/IRS determination letter or a board resolution/)).toBeInTheDocument();
  });

  it('tells a signed-out person that a claimed profile goes to an admin, not straight through', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: OTHER, verified: true });
    loadClaimViewer.mockResolvedValue({ kind: 'signed_out' });
    await renderPage();
    expect(screen.getByText('This profile is already claimed.')).toBeInTheDocument();
    expect(
      screen.getByText(/Because the profile is already claimed, an admin decides/),
    ).toBeInTheDocument();
    expect(screen.queryByText(/approved as soon as you make it/)).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in to claim' })).toBeInTheDocument();
  });

  it('explains why a subdomain or government website cannot confirm a claim', async () => {
    getOrganizationBySlug.mockResolvedValue({
      ...ORG,
      website: 'https://ventura.nationalcharity.org',
    });
    loadClaimViewer.mockResolvedValue(signedIn({ email: 'staff@nationalcharity.org' }));
    await renderPage();
    expect(screen.getByText(/on an address other people share/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Claim with my/ })).not.toBeInTheDocument();
  });

  it('offers the one-click domain claim and the document form on a domain match', async () => {
    loadClaimViewer.mockResolvedValue(signedIn());
    await renderPage();

    const claim = screen.getByRole('button', {
      name: 'Claim with my venturafoodshare.org address',
    });
    expect(claim).toHaveClass('vcn-btn-primary');
    expect(screen.getByLabelText('IRS determination letter or board resolution')).toHaveAttribute(
      'accept',
      '.pdf,.png,.jpg,.jpeg',
    );
    expect(screen.getByLabelText('Anything we should know')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for review' })).toHaveClass(
      'vcn-btn-secondary',
    );
    // Primary at most once per view.
    expect(document.querySelectorAll('.vcn-btn-primary')).toHaveLength(1);
  });

  it('offers only the document path, as the primary action, when the email does not match', async () => {
    loadClaimViewer.mockResolvedValue(signedIn({ email: 'jane@gmail.com' }));
    await renderPage();

    expect(screen.queryByRole('button', { name: /Claim with my/ })).not.toBeInTheDocument();
    expect(screen.getByText(/You are signed in as jane@gmail\.com/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for review' })).toHaveClass('vcn-btn-primary');
  });

  it('says an admin will look at a claim on an organization someone else holds', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: OTHER, verified: true });
    loadClaimViewer.mockResolvedValue(signedIn());
    await renderPage();

    const notice = screen.getByText('This profile is already claimed.').closest('[role="status"]');
    expect(notice).not.toBeNull();
    expect(
      within(notice as HTMLElement).getByText(/goes to an admin as a dispute/),
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Ask for review with my venturafoodshare.org address' }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send for review' })).toBeInTheDocument();
  });

  it('shows a pending claim instead of the forms', async () => {
    loadClaimViewer.mockResolvedValue(
      signedIn({
        claims: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            status: 'pending',
            method: 'document',
            note: null,
            created_at: '2026-10-27T17:00:00.000Z',
          },
        ],
      }),
    );
    await renderPage();

    expect(screen.getByText('Your claim is with us.')).toBeInTheDocument();
    expect(screen.getByText('Sent October 27, 2026.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Claim with my/ })).not.toBeInTheDocument();
  });

  it('shows a pending dispute with the admin line', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: OTHER, verified: true });
    loadClaimViewer.mockResolvedValue(
      signedIn({
        claims: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            status: 'pending',
            method: 'email_domain',
            note: DISPUTE_NOTE,
            created_at: '2026-10-27T17:00:00.000Z',
          },
        ],
      }),
    );
    await renderPage();
    expect(screen.getByText(/an admin will look at both claims/)).toBeInTheDocument();
  });

  it('offers membership to the person who now manages the profile (SPEC 5.10)', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: USER, verified: true });
    loadClaimViewer.mockResolvedValue(signedIn({ role: 'member', orgId: ORG.id }));
    await renderPage();
    expect(screen.getByText('You manage this profile.')).toBeInTheDocument();
    expect(
      screen.getByText('Your profile is verified. Join to post news and sign the agenda.'),
    ).toBeInTheDocument();
    const join = screen.getByRole('link', { name: 'Join the coalition' });
    expect(join).toHaveAttribute('href', '/join');
    expect(join).toHaveClass('vcn-btn-primary');
    expect(screen.getByRole('link', { name: 'Go to your dashboard' })).toHaveAttribute(
      'href',
      '/dashboard',
    );
    expect(document.querySelectorAll('.vcn-btn-primary')).toHaveLength(1);
  });

  it('sends a manager whose organization already holds a membership to the dashboard', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: USER, verified: true });
    loadClaimViewer.mockResolvedValue(
      signedIn({ role: 'member', orgId: ORG.id, membership: true }),
    );
    await renderPage();
    expect(screen.queryByRole('link', { name: 'Join the coalition' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to your dashboard' })).toHaveClass(
      'vcn-btn-primary',
    );
  });

  it('tells someone a dispute was decided against that the profile has moved on', async () => {
    getOrganizationBySlug.mockResolvedValue({ ...ORG, claimed_by: OTHER, verified: true });
    loadClaimViewer.mockResolvedValue(
      signedIn({
        claims: [
          {
            id: '44444444-4444-4444-8444-444444444444',
            status: 'approved',
            method: 'document',
            note: null,
            created_at: '2026-01-05T17:00:00.000Z',
          },
        ],
      }),
    );
    await renderPage();
    expect(screen.getByText('This profile is now managed by someone else.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send for review' })).not.toBeInTheDocument();
  });

  it('is noindex with a title naming the organization', async () => {
    const metadata = await generateMetadata({ params: Promise.resolve({ slug: ORG.slug }) });
    expect(metadata.title).toBe('Claim Ventura Food Share');
    expect(metadata.description).toBeTruthy();
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});
