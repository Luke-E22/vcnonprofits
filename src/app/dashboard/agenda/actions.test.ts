// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));

import { SAVE_FAILED_MESSAGE } from '../_lib/errors';
import { NOT_CONFIGURED_MESSAGE } from '../_lib/member';
import { SIGN_ON_NOT_PUBLIC_MESSAGE, SIGN_ON_NOT_VERIFIED_MESSAGE } from '../_lib/sign-on';
import { IDLE_STATE } from '../_lib/state';
import {
  ORG_ID,
  OTHER_ORG_ID,
  POSITION_ID,
  USER_ID,
  createFakeSupabase,
  formDataOf,
  type FakeSupabase,
  type FakeSupabaseOptions,
} from '../_lib/test-helpers';
import { signOn, withdrawSignOn } from './actions';

/** A verified organization the public can see: the one case Sign on is offered. */
const PUBLIC_ORGANIZATION = { verified: true, irs_status: 'active', admin_hidden: false };

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase({
    ...options,
    responses: { 'organizations.select': { data: PUBLIC_ORGANIZATION }, ...options.responses },
  });
  fake.client = supabase.client;
  return supabase;
}

beforeEach(() => {
  revalidatePath.mockClear();
});

describe('signOn', () => {
  it('inserts a sign-on for the profile org, signed by the member', async () => {
    const supabase = setup();
    const state = await signOn(
      IDLE_STATE,
      formDataOf({ position_id: POSITION_ID, org_id: OTHER_ORG_ID, signed_by: OTHER_ORG_ID }),
    );
    expect(state).toEqual({
      status: 'success',
      message: 'Your organization has signed on.',
      fieldErrors: {},
    });
    expect(supabase.find('sign_ons', 'insert')?.values).toEqual({
      position_id: POSITION_ID,
      org_id: ORG_ID,
      signed_by: USER_ID,
    });
    expect(revalidatePath).toHaveBeenCalledWith('/dashboard/agenda');
    // The profile check reads the member's own organization, never one named in the form.
    const read = supabase.find('organizations', 'select');
    expect(read?.columns).toBe('verified, irs_status, admin_hidden');
    expect(read?.filters).toEqual([['eq', 'id', ORG_ID]]);
  });

  it.each([
    ['an admin hid', { admin_hidden: true }],
    ['an admin merged into another', { admin_hidden: true, irs_status: 'active' }],
    ['the IRS lists as revoked', { irs_status: 'revoked' }],
    ['the IRS no longer lists', { irs_status: 'unknown' }],
  ])(
    'refuses an organization %s, as the position page does, without inserting',
    async (_case, overrides) => {
      const supabase = setup({
        responses: { 'organizations.select': { data: { ...PUBLIC_ORGANIZATION, ...overrides } } },
      });
      const state = await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }));
      expect(state.status).toBe('error');
      expect(state.message).toBe(SIGN_ON_NOT_PUBLIC_MESSAGE);
      expect(state.message).toBe(
        "Your organization's profile is not public, so it cannot sign this position.",
      );
      expect(supabase.find('sign_ons', 'insert')).toBeUndefined();
      expect(revalidatePath).not.toHaveBeenCalled();
    },
  );

  it('refuses an unverified organization before the insert, in the position page words', async () => {
    const supabase = setup({
      responses: {
        'organizations.select': {
          data: { ...PUBLIC_ORGANIZATION, verified: false, admin_hidden: true },
        },
      },
    });
    const state = await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }));
    expect(state.message).toBe(SIGN_ON_NOT_VERIFIED_MESSAGE);
    expect(supabase.find('sign_ons', 'insert')).toBeUndefined();
  });

  it('inserts nothing when the organization cannot be read', async () => {
    const failed = setup({
      responses: { 'organizations.select': { data: null, error: { message: 'timeout' } } },
    });
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message).toBe(
      SAVE_FAILED_MESSAGE,
    );
    expect(failed.find('sign_ons', 'insert')).toBeUndefined();
    const missing = setup({ responses: { 'organizations.select': { data: null } } });
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message).toBe(
      SAVE_FAILED_MESSAGE,
    );
    expect(missing.find('sign_ons', 'insert')).toBeUndefined();
  });

  it('explains a refusal by row level security, as when the position closed meanwhile', async () => {
    setup({
      responses: {
        'sign_ons.insert': {
          error: {
            code: '42501',
            message: 'new row violates row-level security policy for table "sign_ons"',
          },
        },
      },
    });
    const state = await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }));
    expect(state.status).toBe('error');
    expect(state.message).toBe(
      'Your organization could not sign on. Only a verified organization can sign the Policy Agenda, and only while the position is published.',
    );
    expect(revalidatePath).not.toHaveBeenCalled();
  });

  it('explains a second sign-on and a missing position', async () => {
    setup({ responses: { 'sign_ons.insert': { error: { code: '23505', message: 'duplicate' } } } });
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message).toBe(
      'Your organization has already signed this position.',
    );
    setup({ responses: { 'sign_ons.insert': { error: { code: '23503', message: 'fk' } } } });
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message).toBe(
      'That position could not be found.',
    );
  });

  it('refuses a malformed position id and a missing project', async () => {
    const supabase = setup();
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: 'x' }))).status).toBe('error');
    expect(supabase.find('sign_ons', 'insert')).toBeUndefined();
    fake.client = null;
    expect((await signOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message).toBe(
      NOT_CONFIGURED_MESSAGE,
    );
  });
});

describe('withdrawSignOn', () => {
  it("deletes the profile org's own sign-on for the position", async () => {
    const supabase = setup({ responses: { 'sign_ons.delete': { data: [{ id: 'row' }] } } });
    const state = await withdrawSignOn(
      IDLE_STATE,
      formDataOf({ position_id: POSITION_ID, org_id: OTHER_ORG_ID }),
    );
    expect(state.message).toBe('Your sign-on is withdrawn.');
    const removal = supabase.find('sign_ons', 'delete');
    expect(removal?.filters).toEqual([
      ['eq', 'position_id', POSITION_ID],
      ['eq', 'org_id', ORG_ID],
    ]);
    expect(removal?.columns).toBe('id');
  });

  it('says so when there was nothing to withdraw', async () => {
    setup({ responses: { 'sign_ons.delete': { data: [] } } });
    expect(
      (await withdrawSignOn(IDLE_STATE, formDataOf({ position_id: POSITION_ID }))).message,
    ).toBe('Your organization has not signed this position.');
  });
});
