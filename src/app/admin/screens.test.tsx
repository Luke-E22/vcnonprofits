import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
  forgetMatchCandidates: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/admin/match-cache', () => ({ forgetMatchCandidates: mocks.forgetMatchCandidates }));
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

import { ActionMessage } from '@/components/admin/AdminActionForm';
import { OrganizationEditForm } from '@/components/admin/OrganizationEditForm';
import {
  actionError,
  actionOk,
  formValues,
  IDLE_STATE,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { runImport } from '@/lib/irs/run-import';
import {
  eqValue,
  fakeSupabase,
  type FakeResponse,
  type RecordedCall,
  type RecordedQuery,
} from '@/lib/admin/test-helpers';
import { FOUNDING_PARTNER_VECTORS, NEW_WEST_SYMPHONY_EIN } from '@/lib/match/vectors';

import { runIrsRefreshNow } from './data/actions';
import AdminDataPage from './data/page';
import AdminExportsPage from './exports/page';
import AdminMatchPage from './match/page';
import { saveMatchSettings } from './match/actions';
import AdminNewsPage from './news/page';
import { postCoalitionAnnouncement, setNewsFeatured, setNewsVisibility } from './news/actions';
import AdminOrganizationPage from './organizations/[id]/page';
import AdminOrganizationsPage from './organizations/page';
import {
  endOrganizationMembership,
  quickEditOrganization,
  saveOrganizationMembership,
  updateOrganization,
} from './organizations/actions';
import AdminPolicyPositionPage from './policy/[id]/page';
import AdminPolicyPage from './policy/page';
import {
  deletePolicyPosition,
  publishPolicyPosition,
  updatePolicyPosition,
} from './policy/actions';

const ADMIN = { id: '99999999-9999-4999-8999-999999999999', role: 'admin' };
const ORG_ID = '11111111-1111-4111-8111-111111111111';
const POSITION_ID = '22222222-2222-4222-8222-222222222222';
const NEWS_ID = '33333333-3333-4333-8333-333333333333';

const ORGANIZATION = {
  id: ORG_ID,
  ein: '770406042',
  slug: 'new-west-symphony-thousand-oaks',
  name: 'New West Symphony',
  city_normalized: 'Thousand Oaks',
  irs_status: 'active',
  admin_hidden: false,
  merged_into: null as string | null,
  verified: true,
  featured: true,
  featured_comped: false,
  founding_partner: true,
  claimed_by: 'user-1',
  mission: 'Music for the county.',
  website: 'https://newwestsymphony.org',
  donate_url: null,
  cause_areas: ['arts_culture'],
  cities_served: ['Thousand Oaks', 'Camarillo (east)'],
  countywide: true,
  donor_match_eligible: true,
  source: 'manual',
  memberships: { tier: 'founding', status: 'comped' },
  claimant: { email: 'director@newwestsymphony.org' },
};

const POSITION = {
  id: POSITION_ID,
  slug: 'fund-the-organizations-already-doing-the-work',
  title: 'Fund the organizations already doing the work',
  summary: 'A study.',
  position_md: 'The county should study contracting.',
  evidence_md: '> [PLACEHOLDER, CONFIRM with Luke: figures]',
  ask_md: 'The Board directs a study for [CONFIRM service lines].',
  status: 'draft',
  deadline: null,
  created_at: '2026-10-01T16:00:00Z',
  updated_at: '2026-10-01T16:00:00Z',
};

const NEWS = [
  {
    id: NEWS_ID,
    slug: 'coalition-meets-2026-10-27',
    headline: 'The coalition meets in November',
    source: 'coalition',
    status: 'published',
    moderated: false,
    category: 'Coalition',
    featured: true,
    external: false,
    url: null,
    published_at: '2026-10-27T17:00:00Z',
    created_at: '2026-10-27T17:00:00Z',
    organizations: null,
  },
  {
    id: '44444444-4444-4444-8444-444444444444',
    slug: 'feed-item',
    headline: 'Food drive this weekend',
    source: 'rss',
    // Hidden by an admin: moderated, with the status left as it was.
    status: 'published',
    moderated: true,
    category: null,
    featured: false,
    external: true,
    url: 'https://foodshare.example.org/drive',
    published_at: '2026-10-26T17:00:00Z',
    created_at: '2026-10-26T17:00:00Z',
    organizations: {
      name: 'Food Share',
      slug: 'food-share-oxnard',
      irs_status: 'active',
      admin_hidden: false,
    },
  },
  {
    id: '77777777-7777-4777-8777-777777777777',
    slug: 'member-draft',
    headline: 'Our spring gala',
    source: 'member',
    status: 'draft',
    moderated: false,
    category: 'Arts and culture',
    featured: false,
    external: false,
    url: null,
    published_at: null,
    created_at: '2026-10-25T17:00:00Z',
    organizations: {
      name: 'Ojai Arts',
      slug: 'ojai-arts-ojai',
      irs_status: 'active',
      admin_hidden: false,
    },
  },
];

const CANDIDATE = {
  id: ORG_ID,
  slug: ORGANIZATION.slug,
  name: ORGANIZATION.name,
  city_normalized: 'Thousand Oaks',
  cities_served: [],
  countywide: true,
  featured: true,
  founding_partner: true,
  donor_match_eligible: true,
  irs_status: 'active',
  match_vector: FOUNDING_PARTNER_VECTORS[NEW_WEST_SYMPHONY_EIN],
  featured_active: true,
};

const ORGANIC = {
  ...CANDIDATE,
  id: '55555555-5555-4555-8555-555555555555',
  slug: 'arts-council-ventura',
  name: 'Arts Council',
  founding_partner: false,
  featured: false,
  featured_active: false,
};

function respond(call: RecordedCall) {
  if (call.kind === 'rpc') {
    return call.fn === 'match_candidates' ? { data: [CANDIDATE, ORGANIC] } : { data: 0 };
  }
  if (call.kind !== 'query') return undefined;
  const q = call as RecordedQuery;
  const single = q.modifiers.some((m) => m.method === 'maybeSingle' || m.method === 'single');
  switch (q.table) {
    case 'organizations':
      if (q.action !== 'select') return { data: null };
      // Nothing was merged into the organization unless a test says so.
      if (eqValue(q, 'merged_into') !== undefined) return { data: [] };
      return single ? { data: ORGANIZATION } : { data: [ORGANIZATION], count: 1 };
    case 'memberships':
      return {
        data: single
          ? {
              org_id: ORG_ID,
              tier: 'founding',
              status: 'comped',
              featured_addon: false,
              current_period_end: null,
            }
          : [],
      };
    case 'profiles':
      return { data: single ? { email: 'director@newwestsymphony.org' } : [] };
    case 'news_items':
      if (q.action === 'select' && eqValue(q, 'id'))
        return {
          data: { id: NEWS_ID, source: 'coalition', status: 'published', moderated: false },
        };
      if (q.action === 'select' && q.columns === 'slug') return { data: [] };
      return q.action === 'select' ? { data: NEWS, count: NEWS.length } : { data: null };
    case 'policy_positions':
      if (q.action !== 'select') return { data: [{ id: POSITION_ID }] };
      return single ? { data: POSITION } : { data: [POSITION] };
    case 'settings':
      if (single) return { data: null };
      if (q.filters.some((f) => f.method === 'like')) return { data: [] };
      return {
        data: [
          { key: 'match.results_count', value: 3 },
          { key: 'match.featured_max_slots', value: 2 },
          { key: 'match.featured_min_score', value: 0.3 },
          { key: 'match.city_penalty', value: 0.5 },
          { key: 'featured.cap_per_cause', value: null },
        ],
      };
    case 'quiz_results':
      if (single) {
        return {
          data: {
            id: '66666666-6666-4666-8666-666666666666',
            answers: { q1: 'across_county', q3: 'culture', q6: 'money' },
            question_bank_version: 1,
          },
        };
      }
      return {
        data: [
          {
            answers: { q3: 'culture' },
            donor_vector: { 'cause.arts_culture': 1, 'giving.money': 1, 'horizon.build': 1 },
            featured_org_ids: [ORG_ID],
          },
          {
            answers: { q3: 'immediate_help' },
            donor_vector: { 'cause.basic_needs': 1, 'horizon.relief': 1 },
            featured_org_ids: [],
          },
        ],
      };
    case 'import_logs':
      return {
        data: [
          {
            id: 'log-1',
            started_at: '2026-10-01T09:00:00Z',
            finished_at: '2026-10-01T09:04:00Z',
            source: 'irs_bmf refresh',
            counts: {
              new: 3,
              updated: 3852,
              dropped: 1,
              reviewed: 0,
              skipped_subsection: 12,
              revoked: 0,
              notified: 0,
            },
            note: 'October 2026 file',
          },
        ],
      };
    case 'import_review':
      if (q.action !== 'select') return { data: null };
      return {
        data: [
          {
            id: 'r1',
            ein: '770000009',
            name: 'Chatsworth Club',
            city: 'CHATSWORTH',
            zip: '91311',
            reason: 'zip_shared_city_outside',
          },
        ],
        count: 1,
      };
    default:
      return { data: [] };
  }
}

let fake = fakeSupabase(respond);

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  fake = fakeSupabase(respond);
  mocks.requireAdmin.mockResolvedValue(ADMIN);
  mocks.createAdminClient.mockReturnValue(fake.client);
});

afterEach(() => cleanup());

/** A fake whose answers start from respond(), with some calls answered differently. */
function fakeWith(override: (call: RecordedCall) => FakeResponse | undefined) {
  const custom = fakeSupabase((call) => override(call) ?? respond(call));
  mocks.createAdminClient.mockReturnValue(custom.client);
  return custom;
}

function isQuery(call: RecordedCall, table: string, action: RecordedQuery['action']) {
  return call.kind === 'query' && call.table === table && call.action === action;
}

function single(call: RecordedCall): boolean {
  return (
    call.kind === 'query' &&
    call.modifiers.some((m) => m.method === 'maybeSingle' || m.method === 'single')
  );
}

function form(values: Record<string, string | string[]>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) {
    for (const item of Array.isArray(value) ? value : [value]) data.append(key, item);
  }
  return data;
}

describe('Organizations', () => {
  it('lists rows with the public link, EIN, flags, tier and claimant, and keeps filters in the form', async () => {
    render(
      await AdminOrganizationsPage({
        searchParams: Promise.resolve({ q: 'symphony', tier: 'founding' }),
      }),
    );
    const table = screen.getByRole('table', { name: 'Organizations' });
    expect(within(table).getByRole('link', { name: 'New West Symphony' })).toHaveAttribute(
      'href',
      '/directory/new-west-symphony-thousand-oaks',
    );
    expect(within(table).getByText('77-0406042')).toBeInTheDocument();
    expect(within(table).getByText('Yes, founding partner')).toBeInTheDocument();
    expect(within(table).getByText('Founding, comped')).toBeInTheDocument();
    expect(within(table).getByText('director@newwestsymphony.org')).toBeInTheDocument();
    // The row edit sits in the row, closed until asked for.
    const quick = within(table).getByRole('form', { name: 'Quick edit New West Symphony' });
    expect(within(quick).getByLabelText('Founding partner')).toBeChecked();
    expect(within(quick).getByLabelText('Eligible for Donor Match')).toBeChecked();
    expect(within(quick).getByLabelText('Hidden from the site')).not.toBeChecked();
    expect(screen.getByLabelText('Name or EIN')).toHaveValue('symphony');
    expect(screen.getByLabelText('Tier')).toHaveValue('founding');

    const list = fake.calls[0] as RecordedQuery;
    expect(list.columns).toContain('memberships!inner(tier, status)');
    expect(list.filters).toContainEqual({ method: 'ilike', args: ['name', '%symphony%'] });
    expect(list.filters).toContainEqual({ method: 'eq', args: ['memberships.tier', 'founding'] });
    expect(list.modifiers).toContainEqual({ method: 'range', args: [0, 49] });
  });

  it.each([
    ['the IRS lists as revoked', { irs_status: 'revoked' }, 'Hidden: IRS status revoked', false],
    ['an admin hid', { admin_hidden: true }, 'Hidden: admin hide', true],
    [
      'was merged into another',
      { admin_hidden: true, merged_into: '22222222-2222-4222-8222-222222222222' },
      'Hidden: merged into another organization',
      true,
    ],
    [
      'an admin hid and the IRS lists as unknown',
      { admin_hidden: true, irs_status: 'unknown' },
      'Hidden: admin hide, IRS status unknown',
      true,
    ],
  ])(
    'shows Hidden instead of a public profile link for an organization %s',
    async (_label, row, text, adminHidden) => {
      fakeWith((call) =>
        isQuery(call, 'organizations', 'select') && !single(call)
          ? { data: [{ ...ORGANIZATION, ...row }], count: 1 }
          : undefined,
      );
      render(await AdminOrganizationsPage({ searchParams: Promise.resolve({}) }));
      const table = screen.getByRole('table', { name: 'Organizations' });
      expect(within(table).queryByRole('link', { name: 'New West Symphony' })).toBeNull();
      expect(within(table).getByText(text)).toBeInTheDocument();
      // The row edit's box is the admin hide only; an IRS status never ticks it.
      const hidden = within(table).getByLabelText('Hidden from the site');
      if (adminHidden) expect(hidden).toBeChecked();
      else expect(hidden).not.toBeChecked();
    },
  );

  it('tells the admin that unticking the hide on a merged row undoes the merge record', async () => {
    fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && !single(call)
        ? {
            data: [
              {
                ...ORGANIZATION,
                admin_hidden: true,
                merged_into: '22222222-2222-4222-8222-222222222222',
              },
            ],
            count: 1,
          }
        : undefined,
    );
    render(await AdminOrganizationsPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByLabelText('Hidden from the site')).toHaveAccessibleDescription(
      /clears the merge record/,
    );
  });

  it('searches by EIN prefix when the text is digits', async () => {
    render(
      await AdminOrganizationsPage({ searchParams: Promise.resolve({ q: '77-04', page: '2' }) }),
    );
    const list = fake.calls[0] as RecordedQuery;
    expect(list.filters).toContainEqual({ method: 'like', args: ['ein', '7704%'] });
    expect(list.modifiers).toContainEqual({ method: 'range', args: [50, 99] });
  });

  it('renders the edit and merge forms for one organization', async () => {
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    expect(
      screen.getByRole('heading', { level: 2, name: 'New West Symphony' }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('New West Symphony');
    expect(screen.getByLabelText('Arts and culture')).toBeChecked();
    // A place the member saved outside the city list stays on the form.
    expect(screen.getByLabelText('Camarillo (east)')).toBeChecked();
    expect(screen.getByLabelText('Founding partner')).toBeChecked();
    expect(screen.getByLabelText('Featured comp')).not.toBeChecked();
    expect(screen.getByText(/reconcile_featured/)).toBeInTheDocument();
    expect(screen.getByLabelText('Target EIN')).toBeInTheDocument();
    expect(screen.getByText('On: founding partner')).toBeInTheDocument();
    // Membership words, not raw values, and the comp controls for a comped row.
    expect(screen.getByText('Founding, comped')).toBeInTheDocument();
    expect(screen.getByLabelText('Comped tier')).toHaveValue('founding');
    expect(screen.getByRole('button', { name: 'Save the comped membership' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End the comp' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /directory\/new-west-symphony/ })).toBeInTheDocument();
    // The name field says the IRS refresh sets it again.
    expect(screen.getByLabelText('Name')).toHaveAccessibleDescription(/IRS refresh/);
    // The IRS status is read-only information; the hide is the admin hide box.
    expect(screen.queryByRole('combobox', { name: 'IRS status' })).toBeNull();
    expect(
      screen.getByText('From the IRS file. The monthly refresh sets it; it is not edited here.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Not hidden')).toBeInTheDocument();
    expect(screen.getByLabelText('Hidden from the site')).not.toBeChecked();
    expect(screen.getByLabelText('Hidden from the site')).toHaveAccessibleDescription(
      /The IRS refresh never changes this/,
    );
    expect(screen.queryByRole('region', { name: 'Merged into this organization' })).toBeNull();
  });

  it('shows a merged organization: where it went, no public profile link and no merge form', async () => {
    const TARGET_ID = '22222222-2222-4222-8222-222222222222';
    fakeWith((call) => {
      if (isQuery(call, 'organizations', 'select') && single(call)) {
        if (eqValue(call as RecordedQuery, 'id') === TARGET_ID) {
          return { data: { id: TARGET_ID, ein: '770000002', name: 'New West Symphony Orchestra' } };
        }
        return {
          data: {
            ...ORGANIZATION,
            name: 'New West Symphony (duplicate)',
            admin_hidden: true,
            merged_into: TARGET_ID,
          },
        };
      }
      if (isQuery(call, 'memberships', 'select')) {
        return {
          data: {
            tier: 'quarterly',
            status: 'active',
            stripe_subscription_id: 'sub_1',
            featured_addon: false,
            current_period_end: null,
          },
        };
      }
      return undefined;
    });
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    const facts = screen.getByText('Admin hide').closest('div') as HTMLElement;
    expect(facts).toHaveTextContent('Merged into New West Symphony Orchestra (77-0000002)');
    expect(
      within(facts).getByRole('link', { name: 'New West Symphony Orchestra' }),
    ).toHaveAttribute('href', `/admin/organizations/${TARGET_ID}`);
    // The IRS status is information, not a field, and stays as the IRS has it.
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'IRS status' })).toBeNull();
    // No public profile link while it is hidden.
    expect(screen.queryByRole('link', { name: /directory\// })).toBeNull();
    expect(screen.getByText('Hidden')).toBeInTheDocument();
    // The hide box is ticked and says what unticking does to the merge.
    expect(screen.getByLabelText('Hidden from the site')).toBeChecked();
    expect(screen.getByLabelText('Hidden from the site')).toHaveAccessibleDescription(
      /clears the merge record/,
    );
    // Already merged, so no second merge form.
    expect(screen.queryByLabelText('Target EIN')).toBeNull();
    expect(screen.getByText(/is already merged/)).toBeInTheDocument();
    // A Stripe-billed membership is shown, never edited here.
    expect(screen.getByText(/Stripe bills this membership/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Comped tier')).toBeNull();
  });

  it('says Featured stays on through a comped founding membership once founding partner is off', async () => {
    const membership = {
      org_id: ORG_ID,
      tier: 'founding',
      status: 'comped',
      featured_addon: true,
      current_period_end: null,
    };
    fakeWith((call) => {
      if (isQuery(call, 'organizations', 'select') && single(call)) {
        return { data: { ...ORGANIZATION, founding_partner: false } };
      }
      if (isQuery(call, 'memberships', 'select')) return { data: membership };
      return undefined;
    });
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    expect(screen.getByText('On: Featured add-on')).toBeInTheDocument();
    expect(
      screen.getByText('Featured stays on through the founding membership.'),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'New West Symphony is not a founding partner, but its comped founding membership includes the Featured add-on. To remove Featured, save the comp at another tier or end the comp.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'End the comp' })).toBeInTheDocument();
    cleanup();

    // A founding partner, or a founding comp already ended, gets no such note.
    fakeWith((call) => (isQuery(call, 'memberships', 'select') ? { data: membership } : undefined));
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    expect(screen.queryByText(/Featured stays on through the founding membership/)).toBeNull();
    cleanup();
    fakeWith((call) => {
      if (isQuery(call, 'organizations', 'select') && single(call)) {
        return { data: { ...ORGANIZATION, founding_partner: false, featured: false } };
      }
      if (isQuery(call, 'memberships', 'select')) {
        return { data: { ...membership, status: 'canceled' } };
      }
      return undefined;
    });
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    expect(screen.queryByText(/Featured stays on through the founding membership/)).toBeNull();
  });

  it('lists the organizations merged into this one on its edit page', async () => {
    const custom = fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && !single(call)
        ? {
            data: [
              {
                id: '88888888-8888-4888-8888-888888888888',
                ein: '770000009',
                name: 'New West Symphony League',
              },
            ],
          }
        : undefined,
    );
    render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
    const section = screen.getByRole('region', { name: 'Merged into this organization' });
    expect(within(section).getByRole('link', { name: 'New West Symphony League' })).toHaveAttribute(
      'href',
      '/admin/organizations/88888888-8888-4888-8888-888888888888',
    );
    expect(within(section).getByText('(77-0000009)')).toBeInTheDocument();
    const read = custom.calls.find(
      (call) => isQuery(call, 'organizations', 'select') && !single(call),
    ) as RecordedQuery;
    expect(eqValue(read, 'merged_into')).toBe(ORG_ID);
  });

  it('puts a cause area or city error on its group, named by the group and every box in it', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (_state: AdminActionState, formData: FormData) =>
      actionError(
        'Check the fields marked below.',
        {
          cause_areas: 'Choose cause areas from the list.',
          cities_served: 'Keep each city to 100 characters or fewer.',
        },
        [],
        formValues(formData),
      ),
    );
    render(
      <OrganizationEditForm
        action={action}
        organization={{
          id: ORG_ID,
          name: 'New West Symphony',
          mission: null,
          description: null,
          website: null,
          donate_url: null,
          cause_areas: ['arts_culture'],
          cities_served: [],
          countywide: false,
          donor_match_eligible: true,
          featured_comped: false,
          founding_partner: false,
          admin_hidden: false,
          merged: false,
        }}
      />,
    );
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    const causes = await screen.findByRole('group', { name: 'Cause areas' });
    expect(causes).toHaveAccessibleDescription('Choose cause areas from the list.');
    expect(screen.getByLabelText('Arts and culture')).toHaveAccessibleDescription(
      'Choose cause areas from the list.',
    );
    expect(screen.getByLabelText('Arts and culture')).toBeChecked();
    const cities = screen.getByRole('group', { name: 'Cities served' });
    expect(cities).toHaveAccessibleDescription(
      'Leave every city unticked when the cities are not known. Keep each city to 100 characters or fewer.',
    );
    expect(screen.getByLabelText('Ojai')).toHaveAccessibleDescription(
      'Keep each city to 100 characters or fewer.',
    );
    // The error sits in the group, under its legend, once.
    expect(within(causes).getAllByText('Choose cause areas from the list.')).toHaveLength(1);
  });

  it('saves an edit, recomputes Featured through the rpc and reports the result', async () => {
    const state = await updateOrganization(
      IDLE_STATE,
      form({
        id: ORG_ID,
        name: 'New West Symphony',
        mission: '',
        description: '',
        website: 'https://newwestsymphony.org',
        donate_url: '',
        cause_areas: ['arts_culture', 'education'],
        cities_served: ['Thousand Oaks'],
        countywide: 'on',
        donor_match_eligible: 'on',
        featured_comped: 'on',
      }),
    );
    expect(state).toMatchObject({
      status: 'ok',
      message: 'Saved. Featured placement is on after the recompute.',
    });
    expect(fake.writes()).toEqual(['update organizations', 'rpc reconcile_featured']);
    const update = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.action === 'update',
    ) as RecordedQuery;
    expect(update.values).toEqual({
      name: 'New West Symphony',
      mission: null,
      description: null,
      website: 'https://newwestsymphony.org',
      donate_url: null,
      cause_areas: ['arts_culture', 'education'],
      cities_served: ['Thousand Oaks'],
      countywide: true,
      donor_match_eligible: true,
      featured_comped: true,
      founding_partner: false,
      admin_hidden: false,
    });
  });

  describe('the description', () => {
    /** The description an update wrote after the admin form sent `description`. */
    async function savedDescription(description: string) {
      const state = await updateOrganization(
        IDLE_STATE,
        form({ id: ORG_ID, name: 'New West Symphony', description }),
      );
      const update = fake.calls.find((call) => isQuery(call, 'organizations', 'update'));
      return { state, values: (update as RecordedQuery | undefined)?.values };
    }

    it('shows the stored text in a labeled box that holds 10,000 characters', async () => {
      fakeWith((call) =>
        isQuery(call, 'organizations', 'select') && single(call)
          ? {
              data: {
                ...ORGANIZATION,
                description: 'Concerts in Thousand Oaks.\n\n- Youth orchestra',
              },
            }
          : undefined,
      );
      render(await AdminOrganizationPage({ params: Promise.resolve({ id: ORG_ID }) }));
      const box = screen.getByLabelText('Description');
      expect(box.tagName).toBe('TEXTAREA');
      expect(box).toHaveValue('Concerts in Thousand Oaks.\n\n- Youth orchestra');
      expect(box).toHaveAttribute('maxlength', '10000');
      expect(box).toHaveAccessibleDescription(/Markdown/);
    });

    it('saves a corrected description', async () => {
      const { state, values } = await savedDescription('A corrected description.');
      expect(state.status).toBe('ok');
      expect(values).toMatchObject({ description: 'A corrected description.' });
    });

    it('removes a description left blank, spaces included', async () => {
      const { state, values } = await savedDescription('  \n ');
      expect(state.status).toBe('ok');
      expect(values).toMatchObject({ description: null });
    });

    it('stores the line breaks a browser sends as the ones the text already had', async () => {
      // Otherwise saving the form for any reason would look like an edit of a filed description.
      const { values } = await savedDescription('First.\r\n\r\n- One\r\n- Two\r');
      expect(values).toMatchObject({ description: 'First.\n\n- One\n- Two' });
    });

    it('counts a line break once toward the limit', async () => {
      const filled = `${'a'.repeat(5_000)}\r\n${'b'.repeat(4_999)}`;
      const { state, values } = await savedDescription(filled);
      expect(state.status).toBe('ok');
      expect((values as { description: string }).description).toHaveLength(10_000);
    });

    it('refuses more than 10,000 characters, keeps what was typed and writes nothing', async () => {
      const long = 'a'.repeat(10_001);
      const { state } = await savedDescription(long);
      expect(state.status).toBe('error');
      expect(state.fieldErrors.description).toBe(
        'Keep the description to 10,000 characters or fewer.',
      );
      expect(state.values?.description).toEqual([long]);
      expect(fake.writes()).toEqual([]);
    });

    it('shows a refused description under its box and keeps what was typed', async () => {
      const user = userEvent.setup();
      const refusal = 'Keep the description to 10,000 characters or fewer.';
      const action = vi.fn(async (_state: AdminActionState, formData: FormData) =>
        actionError(
          'Check the fields marked below.',
          { description: refusal },
          [],
          formValues(formData),
        ),
      );
      render(
        <OrganizationEditForm
          action={action}
          organization={{
            id: ORG_ID,
            name: 'New West Symphony',
            mission: null,
            description: 'As stored.',
            website: null,
            donate_url: null,
            cause_areas: [],
            cities_served: [],
            countywide: false,
            donor_match_eligible: true,
            featured_comped: false,
            founding_partner: false,
            admin_hidden: false,
            merged: false,
          }}
        />,
      );
      const box = screen.getByLabelText('Description');
      await user.clear(box);
      await user.type(box, 'Typed by the admin.');
      await user.click(screen.getByRole('button', { name: 'Save changes' }));
      expect(await screen.findByText(refusal)).toBeInTheDocument();
      expect(screen.getByLabelText('Description')).toHaveValue('Typed by the admin.');
      expect(screen.getByLabelText('Description')).toHaveAccessibleDescription(
        expect.stringContaining(refusal),
      );
    });

    it('leaves the description alone on the row edit', async () => {
      await quickEditOrganization(IDLE_STATE, form({ id: ORG_ID, donor_match_eligible: 'on' }));
      const update = fake.calls.find((call) => isQuery(call, 'organizations', 'update'));
      expect((update as RecordedQuery).values).not.toHaveProperty('description');
    });
  });

  it('refuses a website that is not http and writes nothing', async () => {
    const state = await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'X', website: 'javascript:alert(1)' }),
    );
    expect(state.status).toBe('error');
    expect(state.fieldErrors.website).toMatch(/https:\/\//);
    expect(state.values?.website).toEqual(['javascript:alert(1)']);
    expect(fake.writes()).toEqual([]);
  });

  it('gives a new founding partner the comped founding membership when it has none', async () => {
    const custom = fakeWith((call) => {
      if (isQuery(call, 'organizations', 'select') && single(call)) {
        return { data: { ...ORGANIZATION, founding_partner: false, featured: false } };
      }
      if (isQuery(call, 'memberships', 'select')) return { data: null };
      return undefined;
    });
    const state = await updateOrganization(
      IDLE_STATE,
      form({
        id: ORG_ID,
        name: 'New West Symphony',
        founding_partner: 'on',
        donor_match_eligible: 'on',
      }),
    );
    expect(state.status).toBe('ok');
    expect(state.details).toContain(
      'A comped founding membership was created, so it can post News.',
    );
    expect(custom.writes()).toEqual([
      'update organizations',
      'insert memberships',
      'rpc reconcile_featured',
    ]);
    const insert = custom.calls.find((call) => isQuery(call, 'memberships', 'insert'));
    expect((insert as RecordedQuery).values).toMatchObject({
      org_id: ORG_ID,
      tier: 'founding',
      status: 'comped',
      posts_per_year: null,
    });
  });

  it('hides with admin_hidden alone, never the IRS status, and says the refresh keeps it', async () => {
    const hiding = await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'New West Symphony', admin_hidden: 'on' }),
    );
    expect(hiding.status).toBe('ok');
    expect(hiding.details).toContain(
      'Hidden from the Directory, News and Donor Match. The IRS refresh never undoes an admin hide.',
    );
    // No settings record any more: the flag on the row is the hide.
    expect(fake.writes()).toEqual(['update organizations', 'rpc reconcile_featured']);
    const update = fake.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toMatchObject({ admin_hidden: true });
    expect((update as RecordedQuery).values).not.toHaveProperty('irs_status');
  });

  it('unhides an admin hide and says when the IRS status still keeps it hidden', async () => {
    const custom = fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && single(call)
        ? { data: { ...ORGANIZATION, admin_hidden: true, irs_status: 'revoked' } }
        : undefined,
    );
    const state = await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'New West Symphony' }),
    );
    expect(state.details).toEqual([
      'The admin hide is removed.',
      'It stays hidden while the IRS lists it as revoked. The IRS refresh decides that.',
    ]);
    expect(custom.writes()).toEqual(['update organizations', 'rpc reconcile_featured']);
    const update = custom.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toMatchObject({ admin_hidden: false });
    expect((update as RecordedQuery).values).not.toHaveProperty('merged_into');
  });

  it('clears the merge record when an admin unhides a merged organization', async () => {
    const custom = fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && single(call)
        ? {
            data: {
              ...ORGANIZATION,
              admin_hidden: true,
              merged_into: '22222222-2222-4222-8222-222222222222',
            },
          }
        : undefined,
    );
    const state = await quickEditOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, donor_match_eligible: 'on' }),
    );
    expect(state.details).toContain(
      'Shown again, and no longer recorded as merged. What the merge moved stays with the other organization.',
    );
    const update = custom.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toEqual({
      donor_match_eligible: true,
      featured_comped: false,
      founding_partner: false,
      admin_hidden: false,
      merged_into: null,
    });
  });

  it('saves the row edit: the flags and the admin hide', async () => {
    const state = await quickEditOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, featured_comped: 'on', founding_partner: 'on', admin_hidden: 'on' }),
    );
    expect(state.status).toBe('ok');
    const update = fake.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toEqual({
      donor_match_eligible: false,
      featured_comped: true,
      founding_partner: true,
      admin_hidden: true,
    });
    expect(fake.writes()).toEqual(['update organizations', 'rpc reconcile_featured']);
  });

  it('comps a membership, refuses one Stripe bills, and ends a comp', async () => {
    const none = fakeWith((call) =>
      isQuery(call, 'memberships', 'select') ? { data: null } : undefined,
    );
    const created = await saveOrganizationMembership(
      IDLE_STATE,
      form({ id: ORG_ID, tier: 'monthly' }),
    );
    expect(created).toMatchObject({ status: 'ok', message: 'Comped monthly membership created.' });
    expect(none.writes()).toEqual(['insert memberships', 'rpc reconcile_featured']);

    const billed = fakeWith((call) =>
      isQuery(call, 'memberships', 'select')
        ? {
            data: {
              id: 'm1',
              tier: 'quarterly',
              status: 'active',
              stripe_subscription_id: 'sub_1',
            },
          }
        : undefined,
    );
    const refused = await saveOrganizationMembership(
      IDLE_STATE,
      form({ id: ORG_ID, tier: 'founding' }),
    );
    expect(refused.message).toMatch(/^Stripe bills this membership/);
    expect(billed.writes()).toEqual([]);

    const comped = fakeWith((call) =>
      isQuery(call, 'memberships', 'select')
        ? { data: { id: 'm1', tier: 'founding', status: 'comped', stripe_subscription_id: null } }
        : undefined,
    );
    const ended = await endOrganizationMembership(IDLE_STATE, form({ id: ORG_ID }));
    expect(ended.message).toBe('The comp ended. The organization can no longer post News.');
    expect(comped.writes()).toEqual(['update memberships', 'rpc reconcile_featured']);
  });
});

describe('News', () => {
  it('lists items with Hide or Unhide by the admin hide, Feature only on coalition items, and a category select', async () => {
    render(await AdminNewsPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'News items' });
    const [, coalition, rss, draft] = within(table).getAllByRole('row');
    expect(within(coalition).getByRole('button', { name: /^Hide / })).toBeInTheDocument();
    expect(within(coalition).getByRole('button', { name: /^Unfeature / })).toBeInTheDocument();
    expect(within(coalition).getByText('Ventura County Nonprofits')).toBeInTheDocument();
    // A published coalition story on the feed links to its page.
    expect(
      within(coalition).getByRole('link', { name: 'The coalition meets in November' }),
    ).toHaveAttribute('href', '/news/coalition-meets-2026-10-27');
    // The admin hide shows beside the status, which stays the member's.
    expect(within(rss).getByRole('button', { name: /^Unhide / })).toBeInTheDocument();
    expect(within(rss).getByText('Published')).toBeInTheDocument();
    expect(within(rss).getByText('Hidden by an admin')).toBeInTheDocument();
    expect(within(rss).queryByRole('button', { name: /Feature/ })).toBeNull();
    expect(within(rss).getByRole('link', { name: /Food drive this weekend/ })).toHaveAttribute(
      'href',
      'https://foodshare.example.org/drive',
    );
    expect(within(coalition).getByLabelText('Category')).toHaveValue('Coalition');
    // A draft is the member's: it can be neither hidden nor published from here.
    expect(within(draft).queryByRole('button', { name: /hide/i })).toBeNull();
    expect(within(draft).getByText('Draft: not on the feed')).toBeInTheDocument();
    expect(screen.getByLabelText('Headline')).toBeInTheDocument();
    expect(screen.getByLabelText('Admin hide')).toHaveValue('');
  });

  it('filters by the admin hide and keeps the filter in the page links', async () => {
    const custom = fakeWith((call) =>
      isQuery(call, 'news_items', 'select') && !single(call)
        ? { data: NEWS, count: 120 }
        : undefined,
    );
    render(await AdminNewsPage({ searchParams: Promise.resolve({ moderated: 'yes' }) }));
    const read = custom.calls.find((call) =>
      isQuery(call, 'news_items', 'select'),
    ) as RecordedQuery;
    expect(eqValue(read, 'moderated')).toBe(true);
    expect(read.columns).toContain('organizations(name, slug, irs_status, admin_hidden)');
    expect(screen.getByLabelText('Admin hide')).toHaveValue('yes');
    const pages = screen.getByRole('navigation', { name: 'News pages' });
    expect(within(pages).getByRole('link', { name: 'Next' })).toHaveAttribute(
      'href',
      '/admin/news?moderated=yes&page=2',
    );
  });

  it('links no story page and says why for a story whose organization is hidden', async () => {
    fakeWith((call) =>
      isQuery(call, 'news_items', 'select') && !single(call)
        ? {
            data: [
              {
                ...NEWS[2],
                status: 'published',
                published_at: '2026-10-25T17:00:00Z',
                organizations: { ...NEWS[2].organizations, admin_hidden: true },
              },
            ],
            count: 1,
          }
        : undefined,
    );
    render(await AdminNewsPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'News items' });
    expect(within(table).queryByRole('link', { name: 'Our spring gala' })).toBeNull();
    expect(
      within(table).getByText('Profile hidden, so its stories are off the feed'),
    ).toBeInTheDocument();
  });

  it('hides and unhides through the admin hide alone and never touches the status', async () => {
    const hidden = fakeWith((call) =>
      isQuery(call, 'news_items', 'update')
        ? { data: [{ id: NEWS_ID, status: 'published' }] }
        : undefined,
    );
    const hide = await setNewsVisibility(IDLE_STATE, form({ id: NEWS_ID, visibility: 'hide' }));
    expect(hide.message).toBe('Story hidden.');
    const update = hidden.calls.find((call) => isQuery(call, 'news_items', 'update'));
    expect((update as RecordedQuery).values).toEqual({ moderated: true });
    expect((update as RecordedQuery).filters).toEqual([
      { method: 'eq', args: ['id', NEWS_ID] },
      { method: 'eq', args: ['moderated', false] },
      { method: 'neq', args: ['status', 'draft'] },
    ]);

    const unhidden = fakeWith((call) =>
      isQuery(call, 'news_items', 'update')
        ? { data: [{ id: NEWS_ID, status: 'published' }] }
        : undefined,
    );
    const unhide = await setNewsVisibility(IDLE_STATE, form({ id: NEWS_ID, visibility: 'unhide' }));
    expect(unhide.message).toBe('Admin hide lifted.');
    const back = unhidden.calls.find((call) => isQuery(call, 'news_items', 'update'));
    expect((back as RecordedQuery).values).toEqual({ moderated: false });
    expect((back as RecordedQuery).filters).toEqual([
      { method: 'eq', args: ['id', NEWS_ID] },
      { method: 'eq', args: ['moderated', true] },
    ]);
  });

  it.each([
    ['hidden', 'The member hid it too, so it stays off the feed.'],
    ['draft', 'It is still a draft, so it stays off the feed.'],
  ])(
    'lifts the admin hide on a story the member left %s and gives the reason it stays off the feed',
    async (status, reason) => {
      fakeWith((call) =>
        isQuery(call, 'news_items', 'update') ? { data: [{ id: NEWS_ID, status }] } : undefined,
      );
      const state = await setNewsVisibility(
        IDLE_STATE,
        form({ id: NEWS_ID, visibility: 'unhide' }),
      );
      expect(state).toMatchObject({
        status: 'ok',
        message: 'Admin hide lifted.',
        details: [reason],
      });
    },
  );

  it('shows on screen why an unhidden story stays off the feed, also after the page refreshes', async () => {
    const user = userEvent.setup();
    const rssId = NEWS[1].id;
    let lifted = false;
    fakeWith((call) => {
      if (isQuery(call, 'news_items', 'update')) {
        lifted = true;
        return { data: [{ id: rssId, status: 'hidden' }] };
      }
      // After the write the list shows the row as the member left it: hidden by the member.
      if (lifted && isQuery(call, 'news_items', 'select') && !single(call)) {
        return {
          data: NEWS.map((item) =>
            item.id === rssId ? { ...item, status: 'hidden', moderated: false } : item,
          ),
          count: NEWS.length,
        };
      }
      return undefined;
    });
    const { rerender } = render(await AdminNewsPage({ searchParams: Promise.resolve({}) }));
    await user.click(screen.getByRole('button', { name: 'Unhide Food drive this weekend' }));
    const notice = await screen.findByRole('status');
    expect(notice).toHaveTextContent('Admin hide lifted.');
    expect(notice).toHaveTextContent('The member hid it too, so it stays off the feed.');

    // The page drawn again, as the action's revalidation does: the row now offers Hide and shows
    // the member's status, and the reason is still there under it.
    rerender(await AdminNewsPage({ searchParams: Promise.resolve({}) }));
    const rss = within(screen.getByRole('table', { name: 'News items' })).getAllByRole('row')[2];
    expect(
      within(rss).getByRole('button', { name: 'Hide Food drive this weekend' }),
    ).toBeInTheDocument();
    expect(within(rss).getByText('Hidden by the member')).toBeInTheDocument();
    expect(
      within(rss).getByText('The member hid it too, so it stays off the feed.'),
    ).toBeInTheDocument();
  });

  it('keeps a row quiet after a plain success and still shows a success with details', () => {
    const { container, rerender } = render(
      <ActionMessage state={actionOk('Story hidden.')} showSuccess={false} />,
    );
    expect(container).toBeEmptyDOMElement();
    rerender(
      <ActionMessage
        state={actionOk('Admin hide lifted.', ['It is still a draft, so it stays off the feed.'])}
        showSuccess={false}
      />,
    );
    expect(screen.getByRole('status')).toHaveTextContent(
      'It is still a draft, so it stays off the feed.',
    );
  });

  it('never touches a draft: hiding one changes no row and says why', async () => {
    fakeWith((call) => (isQuery(call, 'news_items', 'update') ? { data: [] } : undefined));
    const state = await setNewsVisibility(
      IDLE_STATE,
      form({ id: '77777777-7777-4777-8777-777777777777', visibility: 'hide' }),
    );
    expect(state).toMatchObject({
      status: 'error',
      message: 'This story is a draft or already hidden by an admin, so there is nothing to hide.',
    });
  });

  it('refuses to feature an item that is not from the coalition', async () => {
    const memberFake = fakeSupabase(() => ({
      data: { id: NEWS_ID, source: 'member', status: 'published' },
    }));
    mocks.createAdminClient.mockReturnValue(memberFake.client);
    const state = await setNewsFeatured(IDLE_STATE, form({ id: NEWS_ID, featured: 'true' }));
    expect(state.message).toBe('Only coalition announcements can be featured.');
    expect(memberFake.writes()).toEqual([]);
  });

  it('posts a coalition announcement with the member excerpt helper and no organization', async () => {
    const state = await postCoalitionAnnouncement(
      IDLE_STATE,
      form({
        headline: 'The coalition meets in November',
        body: '## Agenda\n\nWe meet on the first Tuesday at the county building.\n\nSecond paragraph.',
        category: 'Coalition',
        featured: 'on',
      }),
    );
    expect(state.status).toBe('ok');
    const insert = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.action === 'insert',
    );
    expect(insert?.values).toMatchObject({
      org_id: null,
      source: 'coalition',
      status: 'published',
      featured: true,
      external: false,
      category: 'Coalition',
      excerpt: 'We meet on the first Tuesday at the county building.',
    });
    expect((insert?.values as { slug: string }).slug).toMatch(
      /^the-coalition-meets-in-november-\d{4}-\d{2}-\d{2}$/,
    );
  });
});

describe('Policy', () => {
  it('lists positions with what blocks publishing, and the new position form', async () => {
    render(await AdminPolicyPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'Policy positions' });
    expect(within(table).getByText('No: Evidence, The ask')).toBeInTheDocument();
    expect(screen.getByRole('form', { name: 'New position' })).toBeInTheDocument();
  });

  it('shows the guard on the edit page and refuses to publish, naming the sections', async () => {
    render(await AdminPolicyPositionPage({ params: Promise.resolve({ id: POSITION_ID }) }));
    expect(screen.getByText('Not ready to publish')).toBeInTheDocument();
    expect(
      screen.getByText('Evidence still contains [PLACEHOLDER. Replace it before publishing.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Mark adopted' })).toBeInTheDocument();

    const state = await publishPolicyPosition(IDLE_STATE, form({ id: POSITION_ID }));
    expect(state.message).toBe(
      'Not published. Evidence still contains [PLACEHOLDER. Replace it before publishing. The ask still contains [CONFIRM. Replace it before publishing.',
    );
    expect(fake.writes()).toEqual([]);
  });

  it('offers no Publish on an adopted position, which would move it back to published', async () => {
    fakeWith((call) =>
      isQuery(call, 'policy_positions', 'select') && single(call)
        ? { data: { ...POSITION, status: 'adopted' } }
        : undefined,
    );
    render(await AdminPolicyPositionPage({ params: Promise.resolve({ id: POSITION_ID }) }));
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Mark adopted' })).toBeNull();
    // A public position is archived before it can be deleted.
    expect(screen.queryByRole('button', { name: 'Delete the position' })).toBeNull();
    expect(screen.getByText(/Set its status to archived/)).toBeInTheDocument();
  });

  it('deletes an unsigned draft and returns to the list, which says so', async () => {
    await expect(
      deletePolicyPosition(IDLE_STATE, form({ id: POSITION_ID, confirm: 'on' })),
    ).rejects.toMatchObject({ digest: expect.stringContaining('/admin/policy?deleted=1') });
    expect(fake.writes()).toEqual(['delete policy_positions']);
    const count = fake.calls.find((call) => isQuery(call, 'sign_ons', 'select'));
    expect((count as RecordedQuery).options).toEqual({ count: 'exact', head: true });

    cleanup();
    render(await AdminPolicyPage({ searchParams: Promise.resolve({ deleted: '1' }) }));
    expect(screen.getByRole('status')).toHaveTextContent('Position deleted.');
  });

  it('refuses to delete without the tick, or a position organizations signed', async () => {
    const unticked = await deletePolicyPosition(IDLE_STATE, form({ id: POSITION_ID }));
    expect(unticked.fieldErrors.confirm).toMatch(/deleted for good/);

    const signed = fakeWith((call) =>
      isQuery(call, 'sign_ons', 'select') ? { data: null, count: 2 } : undefined,
    );
    const state = await deletePolicyPosition(IDLE_STATE, form({ id: POSITION_ID, confirm: 'on' }));
    expect(state.message).toBe(
      'Not deleted. 2 organizations signed it. Keep it archived so the record of who signed stays.',
    );
    expect(signed.writes()).toEqual([]);
  });

  it('refuses to save a placeholder position as published through the status select', async () => {
    const state = await updatePolicyPosition(
      IDLE_STATE,
      form({
        id: POSITION_ID,
        slug: POSITION.slug,
        title: POSITION.title,
        summary: '',
        position_md: POSITION.position_md,
        evidence_md: POSITION.evidence_md,
        ask_md: 'A finished ask.',
        deadline: '',
        status: 'published',
      }),
    );
    expect(state.message).toBe(
      'Not saved as published. Evidence still contains [PLACEHOLDER. Replace it before publishing.',
    );
    expect(fake.writes()).toEqual([]);
  });
});

describe('Donor Match', () => {
  /** A complete version 2 answer set as the quiz sends it, the city question first. */
  const PASTED = {
    q2: 'outside_county',
    q1: 'across_county',
    q3: 'culture',
    q4: 'whole_community',
    q5: 'kid_learns_instrument',
    q6: 'money',
    q7: 'no_preference',
    q8: 'just_the_work',
    q9: 'give_and_go',
    q10: 'youth_orchestra',
    q11: 'not_enough_for_kids',
    q12: 'over_years',
  };

  it('shows the settings, a preview with scores and the distribution with its source line', async () => {
    render(
      await AdminMatchPage({
        searchParams: Promise.resolve({ answers: JSON.stringify(PASTED) }),
      }),
    );
    expect(screen.getByLabelText('Results shown')).toHaveValue(3);
    expect(screen.getByLabelText('Featured cap per cause area')).toHaveValue(null);
    const preview = screen.getByRole('table', { name: 'Results as the donor would see them' });
    expect(within(preview).getByText('New West Symphony')).toBeInTheDocument();
    expect(within(preview).getByText('Featured')).toBeInTheDocument();
    expect(within(preview).getByText('Arts Council')).toBeInTheDocument();
    const distribution = screen.getByRole('table', { name: 'Featured score distribution' });
    expect(within(distribution).getByText('New West Symphony')).toBeInTheDocument();
    // Shown as Featured in one of two quizzes; the arts donor clears the threshold, the relief donor does not.
    expect(within(distribution).getAllByText('50% (1 of 2)')).toHaveLength(2);
    expect(screen.getByText(/^From the last 500 saved quizzes/)).toHaveClass('t-caption');
  });

  it('previews a saved quiz result by id', async () => {
    render(
      await AdminMatchPage({
        searchParams: Promise.resolve({ quiz: '66666666-6666-4666-8666-666666666666' }),
      }),
    );
    expect(
      screen.getByText(/Saved quiz 66666666-6666-4666-8666-666666666666, question bank version 1/),
    ).toBeInTheDocument();
    // A version 1 row has no q2 (Across the county never asked it); it still previews.
    expect(screen.getByText(/No city chosen\./)).toBeInTheDocument();
    expect(
      screen.getByRole('table', { name: 'Results as the donor would see them' }),
    ).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('reports bad pasted JSON in text', async () => {
    render(await AdminMatchPage({ searchParams: Promise.resolve({ answers: 'not json' }) }));
    expect(screen.getByRole('alert')).toHaveTextContent('The answers are not valid JSON.');
  });

  it('refuses a pasted answer set without the city question, as POST /api/match does', async () => {
    const withoutCity: Record<string, string> = { ...PASTED };
    delete withoutCity.q2;
    render(
      await AdminMatchPage({
        searchParams: Promise.resolve({ answers: JSON.stringify(withoutCity) }),
      }),
    );
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The quiz would not send these answers. q2 is not answered.',
    );
    expect(
      screen.queryByRole('table', { name: 'Results as the donor would see them' }),
    ).not.toBeInTheDocument();
  });

  it('saves valid settings and refuses Featured slots that leave no organic result', async () => {
    const refused = await saveMatchSettings(
      IDLE_STATE,
      form({
        results_count: '2',
        featured_max_slots: '2',
        featured_min_score: '0.3',
        city_penalty: '0.5',
        cap_per_cause: '',
      }),
    );
    expect(refused.fieldErrors.featured_max_slots).toMatch(/at least one organic result/);
    expect(fake.writes()).toEqual([]);
    expect(mocks.forgetMatchCandidates).not.toHaveBeenCalled();

    const saved = await saveMatchSettings(
      IDLE_STATE,
      form({
        results_count: '3',
        featured_max_slots: '1',
        featured_min_score: '0.35',
        city_penalty: '0.5',
        cap_per_cause: '4',
      }),
    );
    expect(saved.status).toBe('ok');
    const upsert = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.action === 'upsert',
    );
    expect(upsert?.values).toEqual([
      { key: 'match.results_count', value: 3 },
      { key: 'match.featured_max_slots', value: 1 },
      { key: 'match.featured_min_score', value: 0.35 },
      { key: 'match.city_penalty', value: 0.5 },
      { key: 'featured.cap_per_cause', value: 4 },
    ]);
    expect(fake.writes()).toEqual(['upsert settings']);
    // The next quiz on this server reads the Donor Match candidates again.
    expect(mocks.forgetMatchCandidates).toHaveBeenCalledTimes(1);
    expect(mocks.forgetMatchCandidates).toHaveBeenCalledWith();
  });

  it('keeps the cached candidates when the settings were not saved', async () => {
    fakeWith((call) =>
      isQuery(call, 'settings', 'upsert') ? { error: { message: 'permission denied' } } : undefined,
    );
    const state = await saveMatchSettings(
      IDLE_STATE,
      form({
        results_count: '3',
        featured_max_slots: '1',
        featured_min_score: '0.35',
        city_penalty: '0.5',
        cap_per_cause: '',
      }),
    );
    expect(state).toMatchObject({
      status: 'error',
      message: 'The settings were not saved: permission denied',
    });
    expect(mocks.forgetMatchCandidates).not.toHaveBeenCalled();
  });

  it('clears the cap by removing its row', async () => {
    const saved = await saveMatchSettings(
      IDLE_STATE,
      form({
        results_count: '3',
        featured_max_slots: '2',
        featured_min_score: '0.3',
        city_penalty: '0.5',
        cap_per_cause: '',
      }),
    );
    expect(saved.status).toBe('ok');
    expect(fake.writes()).toEqual(['upsert settings', 'delete settings']);
    expect(mocks.forgetMatchCandidates).toHaveBeenCalledTimes(1);
    const removal = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.action === 'delete',
    );
    expect(removal?.filters).toEqual([{ method: 'in', args: ['key', ['featured.cap_per_cause']] }]);
  });
});

describe('Exports and Data', () => {
  it('links both CSV route handlers with plain anchors in the Button style, for the 44px targets', async () => {
    render(await AdminExportsPage());
    // Plain anchors, so the browser fetches the file on every click. No download attribute, so
    // an error or a sign-in redirect shows in the tab instead of being saved as the CSV.
    for (const link of screen.getAllByRole('link')) {
      expect(link).not.toHaveAttribute('download');
    }
    expect(screen.getByRole('link', { name: 'Download the Prospects CSV' })).toHaveAttribute(
      'href',
      '/admin/exports/prospects.csv',
    );
    expect(screen.getByRole('link', { name: 'Download the members CSV' })).toHaveAttribute(
      'href',
      '/admin/exports/members.csv',
    );
    for (const name of ['Download the Prospects CSV', 'Download the members CSV']) {
      expect(screen.getByRole('link', { name })).toHaveClass('vcn-btn', 'vcn-btn-secondary');
    }
    expect(screen.getByText(/in the public Directory that has not verified/)).toBeInTheDocument();
  });

  it('shows the import log, the refresh button and the review rows, and no re-hide list', async () => {
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: 'Run the IRS refresh now' })).toBeInTheDocument();
    expect(screen.getByText(/can take a few minutes/)).toBeInTheDocument();
    expect(screen.getByText(/neither is an admin hide or merge/)).toBeInTheDocument();
    const log = screen.getByRole('table', { name: 'Import log' });
    expect(within(log).getByText('Updated: 3,852')).toBeInTheDocument();
    expect(within(log).getByText('October 2026 file')).toBeInTheDocument();
    const review = screen.getByRole('table', { name: 'Import review rows' });
    expect(
      within(review).getByRole('button', { name: 'Resolve Chatsworth Club' }),
    ).toBeInTheDocument();
    const reviewRead = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.table === 'import_review',
    );
    expect(reviewRead?.modifiers).toContainEqual({ method: 'range', args: [0, 99] });
    expect(eqValue(reviewRead!, 'resolved')).toBe(false);
    // The refresh never writes an admin hide, so there is nothing to put back.
    expect(screen.queryByRole('button', { name: 'Hide them again' })).toBeNull();
    expect(fake.sequence()).not.toContain('select settings');
    expect(fake.sequence()).not.toContain('select organizations');
  });

  it('runs the refresh and writes nothing after it', async () => {
    vi.mocked(runImport).mockResolvedValue({
      asOf: { month: 'October', year: 2026 },
      kept: 3855,
      counts: { new: 0, updated: 3855, dropped: 0 },
      hidden: [],
    } as unknown as Awaited<ReturnType<typeof runImport>>);
    const state = await runIrsRefreshNow();
    expect(state).toMatchObject({
      status: 'ok',
      message: 'The refresh finished: the October 2026 IRS file, 3,855 county organizations kept.',
    });
    expect(state.details).toEqual([
      'New: 0',
      'Updated: 3,855',
      'Dropped: 0',
      'Profiles hidden this run: 0',
    ]);
    expect(runImport).toHaveBeenCalledTimes(1);
    expect(fake.calls).toEqual([]);
  });
});
