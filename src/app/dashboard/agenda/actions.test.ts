// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

const fake = vi.hoisted(() => ({ client: null as unknown }));
vi.mock('@/lib/supabase/server', () => ({ createClient: async () => fake.client }));
const revalidatePath = vi.hoisted(() => vi.fn());
vi.mock('next/cache', () => ({ revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ getProfile: vi.fn(), loginPath: vi.fn() }));

import { NOT_CONFIGURED_MESSAGE } from '../_lib/member';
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

function setup(options: FakeSupabaseOptions = {}): FakeSupabase {
  const supabase = createFakeSupabase(options);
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
  });

  it('explains a refusal by row level security, as when the profile is not verified', async () => {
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
