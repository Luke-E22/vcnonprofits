// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));

import { NOT_CONFIGURED_MESSAGE, NO_ORGANIZATION_MESSAGE, SIGNED_OUT_MESSAGE } from './_lib/member';
import { CAUSE_LIMIT_ERROR, URL_ERROR, sliderFieldName } from './_lib/schemas';
import { IDLE_STATE } from './_lib/state';
import {
  ORG_ID,
  OTHER_ORG_ID,
  createFakeSupabase,
  formDataOf,
  type FakeSupabase,
  type FakeSupabaseOptions,
} from './_lib/test-helpers';
import { EDITABLE_VECTOR_KEYS } from './_lib/vector-keys';
import { saveProfile } from './actions';

const STORED_VECTOR = { 'size.small': 1, 'size.established': 0, 'giving.money': 1 };

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase({
    responses: {
      'organizations.select': { data: { match_vector: STORED_VECTOR, revenue_amount: 120_000 } },
      'organizations.update': { data: [{ id: ORG_ID }] },
    },
    ...options,
  });
  fake.client = supabase.client;
  return supabase;
}

function profileForm(overrides: Record<string, string | string[]> = {}): FormData {
  return formDataOf({
    mission: 'We feed families in Oxnard.',
    description: 'Our story.',
    website: 'foodshare.example.org',
    phone: '805-555-0100',
    donate_url: 'https://foodshare.example.org/give',
    cause_areas: ['basic_needs'],
    cities_served: ['Oxnard'],
    countywide: 'on',
    ...Object.fromEntries(EDITABLE_VECTOR_KEYS.map((key) => [sliderFieldName(key), '30'])),
    ...overrides,
  });
}

beforeEach(() => {
  revalidatePath.mockClear();
});

describe('saveProfile', () => {
  it("updates only the member-editable columns of the member's own organization", async () => {
    const supabase = setup();
    const state = await saveProfile(IDLE_STATE, profileForm());

    expect(state.status).toBe('success');
    expect(state.message).toBe('Your profile is saved.');
    expect(supabase.writes().map((q) => `${q.table}.${q.operation}`)).toEqual([
      'organizations.select',
      'organizations.update',
    ]);

    const read = supabase.find('organizations', 'select');
    expect(read?.columns).toBe('match_vector, revenue_amount');
    expect(read?.filters).toEqual([['eq', 'id', ORG_ID]]);

    const update = supabase.find('organizations', 'update');
    expect(update?.filters).toEqual([['eq', 'id', ORG_ID]]);
    expect(update?.columns).toBe('id');
    const values = update?.values as Record<string, unknown>;
    expect(Object.keys(values).sort()).toEqual(
      [
        'cause_areas',
        'cities_served',
        'countywide',
        'description',
        'donate_url',
        'match_vector',
        'mission',
        'phone',
        'website',
      ].sort(),
    );
    expect(values).toMatchObject({
      mission: 'We feed families in Oxnard.',
      website: 'https://foodshare.example.org',
      cause_areas: ['basic_needs'],
      cities_served: ['Oxnard'],
      countywide: true,
    });
    const vector = values.match_vector as Record<string, number>;
    expect(vector['cause.basic_needs']).toBe(0.3);
    expect(vector['giving.money']).toBe(1);
    expect(vector['size.small']).toBe(1);
    expect(vector['size.established']).toBe(0);
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard');
  });

  it('ignores any organization id in the form and writes to the profile org', async () => {
    const supabase = setup();
    await saveProfile(IDLE_STATE, profileForm({ org_id: OTHER_ORG_ID, id: OTHER_ORG_ID }));
    const update = supabase.find('organizations', 'update');
    expect(update?.filters).toEqual([['eq', 'id', ORG_ID]]);
    expect(update?.values).not.toHaveProperty('org_id');
    expect(update?.values).not.toHaveProperty('id');
    expect(JSON.stringify(supabase.queries)).not.toContain(OTHER_ORG_ID);
  });

  it("saves logo_path only when it is this organization's own logo path", async () => {
    const supabase = setup();
    await saveProfile(IDLE_STATE, profileForm({ logo_path: `${ORG_ID}/logo.png` }));
    expect(supabase.find('organizations', 'update')?.values).toMatchObject({
      logo_path: `${ORG_ID}/logo.png`,
    });

    const other = setup();
    const state = await saveProfile(
      IDLE_STATE,
      profileForm({ logo_path: `${OTHER_ORG_ID}/logo.png` }),
    );
    expect(state.status).toBe('error');
    expect(state.fieldErrors).toHaveProperty('logo');
    expect(other.find('organizations', 'update')).toBeUndefined();
  });

  it('returns field errors and the typed values, and writes nothing, when the form is invalid', async () => {
    const supabase = setup();
    const state = await saveProfile(
      IDLE_STATE,
      profileForm({
        website: 'javascript:alert(1)',
        cause_areas: ['arts_culture', 'education', 'youth', 'health', 'animals', 'seniors'],
      }),
    );
    expect(state.status).toBe('error');
    expect(state.fieldErrors).toEqual({ website: URL_ERROR, cause_areas: CAUSE_LIMIT_ERROR });
    expect(state.values).toMatchObject({
      website: 'javascript:alert(1)',
      mission: 'We feed families in Oxnard.',
    });
    expect(supabase.writes()).toEqual([]);
  });

  it('reports a refused update in words', async () => {
    setup({
      responses: {
        'organizations.select': { data: { match_vector: null, revenue_amount: null } },
        'organizations.update': {
          data: null,
          error: { code: '42501', message: 'row-level security' },
        },
      },
    });
    const state = await saveProfile(IDLE_STATE, profileForm());
    expect(state.status).toBe('error');
    expect(state.message).toBe(
      'Your profile was not saved. Only a member of this organization can change it.',
    );
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('treats an update that matched no row as not saved', async () => {
    setup({
      responses: {
        'organizations.select': { data: { match_vector: null, revenue_amount: null } },
        'organizations.update': { data: [] },
      },
    });
    const state = await saveProfile(IDLE_STATE, profileForm());
    expect(state.status).toBe('error');
  });

  it('refuses without Supabase, when signed out, and without an organization', async () => {
    fake.client = null;
    expect((await saveProfile(IDLE_STATE, profileForm())).message).toBe(NOT_CONFIGURED_MESSAGE);

    setup({ user: null });
    expect((await saveProfile(IDLE_STATE, profileForm())).message).toBe(SIGNED_OUT_MESSAGE);

    const donor = setup({ profile: { role: 'donor', org_id: ORG_ID } });
    expect((await saveProfile(IDLE_STATE, profileForm())).message).toBe(NO_ORGANIZATION_MESSAGE);
    expect(donor.writes()).toEqual([]);

    setup({ profile: { role: 'member', org_id: null } });
    expect((await saveProfile(IDLE_STATE, profileForm())).message).toBe(NO_ORGANIZATION_MESSAGE);
  });

  it('reads the org id from the signed-in profile', async () => {
    const supabase = setup();
    await saveProfile(IDLE_STATE, profileForm());
    const profileRead = supabase.queries[0];
    expect(profileRead.table).toBe('profiles');
    expect(profileRead.columns).toBe('id, role, org_id, email');
    expect(profileRead.filters).toEqual([['eq', 'id', '11111111-1111-4111-8111-111111111111']]);
  });
});
