import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
  redirect: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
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

import { IDLE_STATE } from '@/lib/admin/action-state';
import {
  eqValue,
  fakeSupabase,
  type FakeResponse,
  type RecordedCall,
  type RecordedQuery,
} from '@/lib/admin/test-helpers';
import { hideKey } from '@/lib/admin/hides';
import { FOUNDING_PARTNER_VECTORS, NEW_WEST_SYMPHONY_EIN } from '@/lib/match/vectors';

import { reapplyAdminHides } from './data/actions';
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
    status: 'hidden',
    category: null,
    featured: false,
    external: true,
    url: 'https://foodshare.example.org/drive',
    published_at: '2026-10-26T17:00:00Z',
    created_at: '2026-10-26T17:00:00Z',
    organizations: { name: 'Food Share', slug: 'food-share-oxnard' },
  },
  {
    id: '77777777-7777-4777-8777-777777777777',
    slug: 'member-draft',
    headline: 'Our spring gala',
    source: 'member',
    status: 'draft',
    category: 'Arts and culture',
    featured: false,
    external: false,
    url: null,
    published_at: null,
    created_at: '2026-10-25T17:00:00Z',
    organizations: { name: 'Ojai Arts', slug: 'ojai-arts-ojai' },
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
        return { data: { id: NEWS_ID, source: 'coalition', status: 'published' } };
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

  it('links only an active organization to its public profile', async () => {
    fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && !single(call)
        ? { data: [{ ...ORGANIZATION, irs_status: 'revoked' }], count: 1 }
        : undefined,
    );
    render(await AdminOrganizationsPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'Organizations' });
    expect(within(table).queryByRole('link', { name: 'New West Symphony' })).toBeNull();
    expect(within(table).getByText('Hidden: IRS status revoked')).toBeInTheDocument();
    expect(within(table).getByLabelText('Hidden from the site')).toBeChecked();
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
  });

  it('shows a hidden organization with its admin hide and no public profile link', async () => {
    fakeWith((call) => {
      if (isQuery(call, 'organizations', 'select') && single(call)) {
        return { data: { ...ORGANIZATION, irs_status: 'active' } };
      }
      if (isQuery(call, 'settings', 'select') && single(call)) {
        return {
          data: {
            key: hideKey(ORG_ID),
            value: {
              ein: '770000009',
              name: 'New West Symphony',
              reason: 'merged',
              irs_status: 'unknown',
              target_ein: '770406042',
              at: '2026-10-01T16:00:00Z',
            },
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
    expect(
      screen.getByText(
        'Merged into 77-0406042 on October 1, 2026. The IRS refresh showed it again; the Data screen hides it again.',
      ),
    ).toBeInTheDocument();
    // A Stripe-billed membership is shown, never edited here.
    expect(screen.getByText(/Stripe bills this membership/)).toBeInTheDocument();
    expect(screen.queryByLabelText('Comped tier')).toBeNull();
  });

  it('saves an edit, recomputes Featured through the rpc and reports the result', async () => {
    const state = await updateOrganization(
      IDLE_STATE,
      form({
        id: ORG_ID,
        name: 'New West Symphony',
        mission: '',
        website: 'https://newwestsymphony.org',
        donate_url: '',
        cause_areas: ['arts_culture', 'education'],
        cities_served: ['Thousand Oaks'],
        countywide: 'on',
        donor_match_eligible: 'on',
        featured_comped: 'on',
        irs_status: 'active',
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
      website: 'https://newwestsymphony.org',
      donate_url: null,
      cause_areas: ['arts_culture', 'education'],
      cities_served: ['Thousand Oaks'],
      countywide: true,
      donor_match_eligible: true,
      featured_comped: true,
      founding_partner: false,
      irs_status: 'active',
    });
  });

  it('refuses a website that is not http and writes nothing', async () => {
    const state = await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'X', website: 'javascript:alert(1)', irs_status: 'active' }),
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
        irs_status: 'active',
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

  it('records a hide so the IRS refresh cannot quietly undo it, and clears it on unhide', async () => {
    const hiding = await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'New West Symphony', irs_status: 'revoked' }),
    );
    expect(hiding.status).toBe('ok');
    expect(fake.writes()).toEqual([
      'update organizations',
      'upsert settings',
      'rpc reconcile_featured',
    ]);
    const upsert = fake.calls.find((call) => isQuery(call, 'settings', 'upsert'));
    expect((upsert as RecordedQuery).values).toMatchObject({
      key: hideKey(ORG_ID),
      value: { reason: 'hidden', irs_status: 'revoked', ein: '770406042' },
    });

    const unhide = fakeWith((call) =>
      isQuery(call, 'organizations', 'select') && single(call)
        ? { data: { ...ORGANIZATION, irs_status: 'revoked' } }
        : undefined,
    );
    await updateOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, name: 'New West Symphony', irs_status: 'active' }),
    );
    expect(unhide.writes()).toEqual([
      'update organizations',
      'delete settings',
      'rpc reconcile_featured',
    ]);
  });

  it('saves the row edit: flags, and Hidden as IRS status unknown with the hide recorded', async () => {
    const state = await quickEditOrganization(
      IDLE_STATE,
      form({ id: ORG_ID, featured_comped: 'on', founding_partner: 'on', hidden: 'on' }),
    );
    expect(state.status).toBe('ok');
    const update = fake.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toEqual({
      donor_match_eligible: false,
      featured_comped: true,
      founding_partner: true,
      irs_status: 'unknown',
    });
    expect(fake.writes()).toEqual([
      'update organizations',
      'upsert settings',
      'rpc reconcile_featured',
    ]);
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
  it('lists items with Hide or Unhide, Feature only on coalition items, and a category select', async () => {
    render(await AdminNewsPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'News items' });
    const [, coalition, rss, draft] = within(table).getAllByRole('row');
    expect(within(coalition).getByRole('button', { name: /^Hide / })).toBeInTheDocument();
    expect(within(coalition).getByRole('button', { name: /^Unfeature / })).toBeInTheDocument();
    expect(within(coalition).getByText('Ventura County Nonprofits')).toBeInTheDocument();
    expect(within(rss).getByRole('button', { name: /^Unhide / })).toBeInTheDocument();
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
  });

  it('hides only a published story and unhides only a hidden one', async () => {
    const hidden = fakeWith((call) =>
      isQuery(call, 'news_items', 'update') ? { data: [{ id: NEWS_ID }] } : undefined,
    );
    const hide = await setNewsVisibility(IDLE_STATE, form({ id: NEWS_ID, visibility: 'hide' }));
    expect(hide.message).toBe('Story hidden.');
    const update = hidden.calls.find((call) => isQuery(call, 'news_items', 'update'));
    expect((update as RecordedQuery).values).toEqual({ status: 'hidden' });
    expect((update as RecordedQuery).filters).toEqual([
      { method: 'eq', args: ['id', NEWS_ID] },
      { method: 'eq', args: ['status', 'published'] },
    ]);

    const unhidden = fakeWith((call) =>
      isQuery(call, 'news_items', 'update') ? { data: [{ id: NEWS_ID }] } : undefined,
    );
    await setNewsVisibility(IDLE_STATE, form({ id: NEWS_ID, visibility: 'unhide' }));
    const back = unhidden.calls.find((call) => isQuery(call, 'news_items', 'update'));
    expect((back as RecordedQuery).values).toEqual({ status: 'published' });
    expect(eqValue(back as RecordedQuery, 'status')).toBe('hidden');
  });

  it('never publishes a draft: hiding one changes no row and says why', async () => {
    fakeWith((call) => (isQuery(call, 'news_items', 'update') ? { data: [] } : undefined));
    const state = await setNewsVisibility(
      IDLE_STATE,
      form({ id: '77777777-7777-4777-8777-777777777777', visibility: 'hide' }),
    );
    expect(state).toMatchObject({
      status: 'error',
      message: 'Only a published story can be hidden. This one is a draft or already hidden.',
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
  it('shows the settings, a preview with scores and the distribution with its source line', async () => {
    render(
      await AdminMatchPage({
        searchParams: Promise.resolve({ answers: '{"q3": "culture", "q6": "money"}' }),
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
  });

  it('reports bad pasted JSON in text', async () => {
    render(await AdminMatchPage({ searchParams: Promise.resolve({ answers: 'not json' }) }));
    expect(screen.getByRole('alert')).toHaveTextContent('The answers are not valid JSON.');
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
    const removal = fake.calls.find(
      (call): call is RecordedQuery => call.kind === 'query' && call.action === 'delete',
    );
    expect(removal?.filters).toEqual([{ method: 'in', args: ['key', ['featured.cap_per_cause']] }]);
  });
});

describe('Exports and Data', () => {
  it('links both CSV route handlers as plain downloads', async () => {
    render(await AdminExportsPage());
    expect(screen.getByRole('link', { name: 'Download the Prospects CSV' })).toHaveAttribute(
      'href',
      '/admin/exports/prospects.csv',
    );
    expect(screen.getByRole('link', { name: 'Download the members CSV' })).toHaveAttribute(
      'href',
      '/admin/exports/members.csv',
    );
    // The Button classes give each a 44px target.
    for (const name of ['Download the Prospects CSV', 'Download the members CSV']) {
      expect(screen.getByRole('link', { name })).toHaveClass('vcn-btn', 'vcn-btn-secondary');
    }
  });

  it('shows the import log, the refresh button and the review rows', async () => {
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    expect(screen.getByRole('button', { name: 'Run the IRS refresh now' })).toBeInTheDocument();
    expect(screen.getByText(/can take a few minutes/)).toBeInTheDocument();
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
    expect(screen.getByText('None. Every admin hide and merge is in place.')).toBeInTheDocument();
  });

  const HIDE_ROW = {
    key: hideKey(ORG_ID),
    value: {
      ein: '770406042',
      name: 'New West Symphony (duplicate)',
      reason: 'merged',
      irs_status: 'unknown',
      target_ein: '770000002',
      at: '2026-10-01T16:00:00Z',
    },
  };

  function undoneWorld() {
    return fakeWith((call) => {
      if (isQuery(call, 'settings', 'select') && !single(call)) return { data: [HIDE_ROW] };
      if (isQuery(call, 'organizations', 'select') && !single(call)) {
        return { data: [{ id: ORG_ID, irs_status: 'active' }] };
      }
      if (isQuery(call, 'organizations', 'update')) return { data: [{ id: ORG_ID }] };
      return undefined;
    });
  }

  it('lists the admin hides the refresh undid, with a button to put them back', async () => {
    undoneWorld();
    render(await AdminDataPage({ searchParams: Promise.resolve({}) }));
    const table = screen.getByRole('table', { name: 'Admin hides the refresh undid' });
    expect(
      within(table).getByRole('link', { name: 'New West Symphony (duplicate)' }),
    ).toHaveAttribute('href', `/admin/organizations/${ORG_ID}`);
    expect(within(table).getByText('Merged into 77-0000002')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Hide them again' })).toBeInTheDocument();
  });

  it('puts the undone hides back with the status the admin chose', async () => {
    const world = undoneWorld();
    const state = await reapplyAdminHides();
    expect(state).toMatchObject({ status: 'ok', message: '1 organization is hidden again.' });
    const update = world.calls.find((call) => isQuery(call, 'organizations', 'update'));
    expect((update as RecordedQuery).values).toEqual({ irs_status: 'unknown' });
    expect(eqValue(update as RecordedQuery, 'irs_status')).toBe('active');
  });
});
