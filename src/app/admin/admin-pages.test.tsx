import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  usePathname: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/claims/review', () => ({
  approveClaim: vi.fn(),
  rejectClaim: vi.fn(),
  REVIEW_NOTE_MAX_LENGTH: 1000,
}));
vi.mock('@/lib/irs/run-import', () => ({
  runImport: vi.fn(),
  SupabaseImportStore: class {},
  ImportRefusedError: class extends Error {},
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  usePathname: mocks.usePathname,
}));

import { AdminTabList, isAdminTabCurrent } from '@/components/admin/AdminTabList';

import AdminLayout, { metadata as layoutMetadata } from './layout';
import AdminHomePage, { metadata as homeMetadata } from './page';
import AdminClaimsPage, { metadata as claimsMetadata } from './claims/page';
import AdminDataPage, { metadata as dataMetadata } from './data/page';
import AdminExportsPage, { metadata as exportsMetadata } from './exports/page';
import AdminMatchPage, { metadata as matchMetadata } from './match/page';
import AdminNewsPage, { metadata as newsMetadata } from './news/page';
import AdminOrganizationPage, { metadata as organizationMetadata } from './organizations/[id]/page';
import AdminOrganizationsPage, { metadata as organizationsMetadata } from './organizations/page';
import AdminPolicyPositionPage, { metadata as positionMetadata } from './policy/[id]/page';
import AdminPolicyPage, { metadata as policyMetadata } from './policy/page';
import AdminStatsPage, { metadata as statsMetadata } from './stats/page';

const NOTICE = 'Admin needs a Supabase project. This preview has none.';
const ID = '11111111-1111-4111-8111-111111111111';
const noSearch = { searchParams: Promise.resolve({}) };
const withId = { params: Promise.resolve({ id: ID }) };

const PAGES: Array<[string, () => Promise<ReactElement>, string]> = [
  ['/admin', () => AdminHomePage(noSearch), 'Organizations'],
  ['/admin/organizations', () => AdminOrganizationsPage(noSearch), 'Organizations'],
  ['/admin/organizations/[id]', () => AdminOrganizationPage(withId), 'Edit organization'],
  ['/admin/claims', () => AdminClaimsPage(), 'Claims'],
  ['/admin/news', () => AdminNewsPage(noSearch), 'News'],
  ['/admin/policy', () => AdminPolicyPage(noSearch), 'Policy Agenda'],
  ['/admin/policy/[id]', () => AdminPolicyPositionPage(withId), 'Edit position'],
  ['/admin/match', () => AdminMatchPage(noSearch), 'Donor Match'],
  ['/admin/stats', () => AdminStatsPage(), 'Sector numbers'],
  ['/admin/exports', () => AdminExportsPage(), 'Exports'],
  ['/admin/data', () => AdminDataPage(noSearch), 'IRS data'],
];

beforeEach(() => {
  mocks.requireAdmin.mockReset();
  mocks.createAdminClient.mockReset();
  mocks.usePathname.mockReset();
});

afterEach(() => cleanup());

describe('admin pages in preview mode', () => {
  it.each(PAGES)('%s renders the not-configured notice', async (_path, renderPage, heading) => {
    mocks.requireAdmin.mockResolvedValue(null);
    render(await renderPage());
    expect(screen.getByRole('heading', { level: 2, name: heading })).toBeInTheDocument();
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(NOTICE);
    expect(notice).toHaveClass('vcn-notice-pacific');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(PAGES)(
    '%s says the service role key is missing when only that is unset',
    async (_path, renderPage) => {
      mocks.requireAdmin.mockResolvedValue({ id: 'admin-1', role: 'admin' });
      mocks.createAdminClient.mockReturnValue(null);
      render(await renderPage());
      expect(screen.getByRole('status')).toHaveTextContent(
        'Admin needs the Supabase service role key.',
      );
    },
  );

  it('gives every page a title and a description', () => {
    for (const metadata of [
      homeMetadata,
      organizationsMetadata,
      organizationMetadata,
      claimsMetadata,
      newsMetadata,
      policyMetadata,
      positionMetadata,
      matchMetadata,
      statsMetadata,
      exportsMetadata,
      dataMetadata,
    ]) {
      expect(metadata.title).toBeTruthy();
      expect(metadata.description).toBeTruthy();
    }
    expect(layoutMetadata.robots).toEqual({ index: false, follow: false });
  });
});

describe('the admin layout and tabs', () => {
  it('has the one h1 and the eight tabs, with the current one marked', () => {
    mocks.usePathname.mockReturnValue('/admin/news');
    render(
      <AdminLayout>
        <p>Child</p>
      </AdminLayout>,
    );
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    expect(screen.getByRole('heading', { level: 1, name: 'Admin' })).toBeInTheDocument();
    const nav = screen.getByRole('navigation', { name: 'Admin sections' });
    const links = Array.from(nav.querySelectorAll('a')).map((link) => link.textContent);
    expect(links).toEqual([
      'Organizations',
      'Claims',
      'News',
      'Policy',
      'Donor Match',
      'Sector numbers',
      'Exports',
      'Data',
    ]);
    expect(screen.getByRole('link', { name: 'News' })).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Claims' })).not.toHaveAttribute('aria-current');
  });

  it('marks Organizations on /admin and on an organization page', () => {
    expect(isAdminTabCurrent('/admin', '/admin/organizations')).toBe(true);
    expect(isAdminTabCurrent(`/admin/organizations/${ID}`, '/admin/organizations')).toBe(true);
    expect(isAdminTabCurrent('/admin/policy/x', '/admin/organizations')).toBe(false);
    render(<AdminTabList current="/admin" />);
    expect(screen.getByRole('link', { name: 'Organizations' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  });

  it('puts Sector numbers after Donor Match and marks it on /admin/stats', () => {
    render(<AdminTabList current="/admin/stats" />);
    const tab = screen.getByRole('link', { name: 'Sector numbers' });
    expect(tab).toHaveAttribute('href', '/admin/stats');
    expect(tab).toHaveAttribute('aria-current', 'page');
    expect(screen.getByRole('link', { name: 'Donor Match' })).not.toHaveAttribute('aria-current');
  });
});
