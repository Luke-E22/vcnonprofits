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

describe('Profile tab notes on what the import filled in', () => {
  const FILED_TEXT = 'From your latest IRS filing. Edit it to make it yours.';
  const FILED_WEBSITE = 'From your latest IRS filing.';
  const FOUND_LINK = 'We found this on your website. Check that it goes to your donation page.';
  const VALUES = {
    mission: 'We feed families.',
    description: 'Programs reported to the IRS:\n\n- Groceries',
    website: 'https://foodshare.example.org',
    donate_url: 'https://foodshare.example.org/give',
  };
  const SOURCES = {
    mission_source: 'Form 990, tax year 2024',
    description_source: 'Form 990, tax year 2024',
    website_source: 'Form 990, tax year 2024',
    donate_url_source: 'https://foodshare.example.org/',
  };

  it('shows none on a database without the source columns', async () => {
    await renderProfile(VALUES);
    expect(screen.getByLabelText('Mission')).toHaveValue('We feed families.');
    expect(screen.queryByText(FILED_TEXT)).toBeNull();
    expect(screen.queryByText(FILED_WEBSITE)).toBeNull();
    expect(screen.queryByText(FOUND_LINK)).toBeNull();
  });

  it('names where each filled field came from, in the caption style', async () => {
    await renderProfile({ ...VALUES, ...SOURCES });
    const textNotes = screen.getAllByText(FILED_TEXT);
    expect(textNotes).toHaveLength(2);
    for (const note of [
      ...textNotes,
      screen.getByText(FILED_WEBSITE),
      screen.getByText(FOUND_LINK),
    ]) {
      expect(note.tagName).toBe('P');
      expect(note.className).toBe('t-caption text-ink-muted');
    }
  });

  it('sits each note under its own field and ties it to the control', async () => {
    await renderProfile({ ...VALUES, ...SOURCES });
    const expected: Array<[string, string]> = [
      ['Mission', FILED_TEXT],
      ['Description', FILED_TEXT],
      ['Website', FILED_WEBSITE],
      ['Donate page', FOUND_LINK],
    ];
    for (const [label, note] of expected) {
      const field = screen.getByLabelText(label);
      const line = field.closest('.vcn-form-field')?.nextElementSibling;
      expect(line).toHaveTextContent(note);
      expect(field).toHaveAccessibleDescription(expect.stringContaining(note));
    }
  });

  it('keeps the field hints the form already had', async () => {
    await renderProfile({ ...VALUES, ...SOURCES });
    expect(screen.getByLabelText('Donate page')).toHaveAccessibleDescription(
      expect.stringContaining('Your own donation page.'),
    );
  });

  it('drops the note from a field a person has edited, and only that one', async () => {
    await renderProfile({ ...VALUES, ...SOURCES, mission_source: null, donate_url_source: null });
    expect(screen.getAllByText(FILED_TEXT)).toHaveLength(1);
    expect(screen.getByLabelText('Mission')).not.toHaveAccessibleDescription(
      expect.stringContaining(FILED_TEXT),
    );
    expect(screen.getByLabelText('Description')).toHaveAccessibleDescription(
      expect.stringContaining(FILED_TEXT),
    );
    expect(screen.queryByText(FOUND_LINK)).toBeNull();
    expect(screen.getByText(FILED_WEBSITE)).toBeInTheDocument();
  });

  it('shows no note under an empty field, whatever its source says', async () => {
    await renderProfile({
      ...SOURCES,
      mission: '  ',
      description: null,
      website: '',
      donate_url: null,
    });
    expect(screen.queryByText(FILED_TEXT)).toBeNull();
    expect(screen.queryByText(FILED_WEBSITE)).toBeNull();
    expect(screen.queryByText(FOUND_LINK)).toBeNull();
  });
});
