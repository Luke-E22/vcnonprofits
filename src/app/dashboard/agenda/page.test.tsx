/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
const state = vi.hoisted(() => ({ page: null as unknown, positions: [] as unknown[] }));
vi.mock('../_lib/member', () => ({ loadMemberPage: async () => state.page }));
vi.mock('@/lib/data', () => ({ data: { listPolicyPositions: async () => state.positions } }));
vi.mock('./actions', () => ({ signOn: vi.fn(), withdrawSignOn: vi.fn() }));

import {
  POSITION_ID,
  createFakeSupabase,
  dashboardOrganization,
  readyMemberPage,
} from '../_lib/test-helpers';
import DashboardAgendaPage from './page';

const POSITION = {
  id: POSITION_ID,
  slug: 'fund-the-organizations-already-doing-the-work',
  title: 'Fund the organizations already doing the work',
  summary: 'Study contracting social services to county nonprofits.',
  position_md: null,
  evidence_md: null,
  ask_md: null,
  status: 'published',
  deadline: '2026-12-01',
  created_at: '2026-10-01T00:00:00Z',
  updated_at: '2026-10-01T00:00:00Z',
  signOnCount: 2,
};

afterEach(cleanup);

async function renderAgenda(
  verified: boolean,
  overrides: Partial<ReturnType<typeof dashboardOrganization>> = {},
) {
  const supabase = createFakeSupabase({ responses: { 'sign_ons.select': { data: [] } } });
  state.page = readyMemberPage(supabase, dashboardOrganization({ verified, ...overrides }));
  state.positions = [POSITION];
  render(await DashboardAgendaPage());
}

describe('Agenda tab', () => {
  it('gives an unverified organization the SPEC 5.9 sentence instead of Sign on', async () => {
    await renderAgenda(false);
    expect(screen.queryByRole('button', { name: /Sign on/ })).toBeNull();
    expect(screen.getByText('Claim your profile to sign on.')).toBeInTheDocument();
    expect(
      screen.getByText('Only verified organizations can sign the Policy Agenda.'),
    ).toBeInTheDocument();
  });

  it('shows Sign on to a verified organization, with the deadline labeled as on the public page', async () => {
    await renderAgenda(true);
    expect(screen.getByRole('button', { name: `Sign on: ${POSITION.title}` })).toBeInTheDocument();
    expect(screen.queryByText('Claim your profile to sign on.')).toBeNull();
    expect(screen.getByText('Deadline Dec 1, 2026')).toBeInTheDocument();
    expect(screen.queryByText(/while its profile is hidden/)).toBeNull();
  });

  it('offers no Sign on to a verified organization an admin hid or merged, and says why', async () => {
    await renderAgenda(true, { admin_hidden: true });
    expect(screen.queryByRole('button', { name: /Sign on/ })).toBeNull();
    expect(
      screen.getByText('Your organization cannot sign while its profile is hidden.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'The coalition has hidden your profile. Sign on comes back once the profile is public again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Sign on is closed while your profile is hidden.')).toBeInTheDocument();
    // Verified already, so not the claim prompt.
    expect(screen.queryByText('Claim your profile to sign on.')).toBeNull();
  });

  it('offers no Sign on to a verified organization the IRS no longer lists as active', async () => {
    await renderAgenda(true, { irs_status: 'revoked' });
    expect(screen.queryByRole('button', { name: /Sign on/ })).toBeNull();
    expect(
      screen.getByText(
        'The latest IRS file does not list your organization as active. Sign on comes back once the profile is public again.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Sign on is closed while your profile is hidden.')).toBeInTheDocument();
  });
});
