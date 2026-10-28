/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown }));
vi.mock('./_lib/member', () => ({ loadMemberPage: async () => state.page }));
vi.mock('./actions', () => ({ saveProfile: vi.fn() }));
vi.mock('next/navigation', () => ({ usePathname: () => '/dashboard' }));

import { createFakeSupabase, dashboardOrganization, readyMemberPage } from './_lib/test-helpers';
import DashboardProfilePage from './page';

afterEach(cleanup);

async function renderProfile(overrides: Parameters<typeof dashboardOrganization>[0] = {}) {
  state.page = readyMemberPage(createFakeSupabase(), dashboardOrganization(overrides));
  render(await DashboardProfilePage());
}

describe('Profile tab', () => {
  it('links a public profile', async () => {
    await renderProfile();
    expect(screen.getByRole('link', { name: 'View your public profile' })).toHaveAttribute(
      'href',
      '/directory/food-share-oxnard',
    );
    expect(screen.queryByText('Your profile is hidden from the Directory.')).toBeNull();
  });

  it('says the IRS file hides the profile, with no link to it', async () => {
    await renderProfile({ irs_status: 'revoked' });
    expect(screen.getByText('Your profile is hidden from the Directory.')).toBeInTheDocument();
    expect(
      screen.getByText(
        'The latest IRS file does not list your organization as active. While it is hidden, the Directory, Donor Match and News leave your organization out. You can still edit your profile here.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View your public profile' })).toBeNull();
  });

  it('says the coalition hid the profile when an admin did, even while the IRS lists it', async () => {
    await renderProfile({ irs_status: 'active', admin_hidden: true });
    expect(screen.getByText(/^The coalition has hidden your profile\./)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View your public profile' })).toBeNull();
  });
});
