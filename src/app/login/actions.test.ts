// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

type OtpCall = { email: string; options?: { emailRedirectTo?: string } };
type OtpResult = {
  data: unknown;
  error: { status?: number; code?: string; message: string } | null;
};

const signInWithOtp = vi.hoisted(() =>
  vi.fn<(credentials: OtpCall) => Promise<OtpResult>>(async () => ({ data: {}, error: null })),
);
const createClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/server', () => ({ createClient: createClientMock }));

import { site } from '@/config/site';

import { requestMagicLink } from './actions';
import { INITIAL_LOGIN_STATE, LOGIN_COPY } from './state';

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

function callback(next?: string): string {
  const base = new URL('/auth/callback', site.url).toString();
  return next ? `${base}?next=${encodeURIComponent(next)}` : base;
}

beforeEach(() => {
  signInWithOtp.mockClear();
  createClientMock.mockReset();
  createClientMock.mockResolvedValue({ auth: { signInWithOtp } });
});

describe('requestMagicLink', () => {
  it('asks Supabase for a magic link that comes back to /auth/callback with the destination', async () => {
    const state = await requestMagicLink(
      INITIAL_LOGIN_STATE,
      form({ email: '  Jane@VenturaFoodShare.org ', next: '/claim/ventura-food-share-ventura' }),
    );
    expect(state).toEqual({ status: 'sent', email: 'Jane@VenturaFoodShare.org' });
    expect(signInWithOtp).toHaveBeenCalledTimes(1);
    expect(signInWithOtp).toHaveBeenCalledWith({
      email: 'Jane@VenturaFoodShare.org',
      options: { emailRedirectTo: callback('/claim/ventura-food-share-ventura') },
    });
  });

  it('drops a next that leaves the site, so the callback picks the page for their role', async () => {
    for (const next of [
      'https://evil.example/phish',
      '//evil.example',
      '/\\evil.example',
      'javascript:alert(1)',
      '',
    ]) {
      signInWithOtp.mockClear();
      await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane@example.org', next }));
      const redirect = signInWithOtp.mock.calls[0][0].options?.emailRedirectTo ?? '';
      expect(redirect).toBe(callback());
      expect(redirect).not.toContain('evil');
    }
  });

  it('shows a field error for a missing or malformed address and sends nothing', async () => {
    expect(await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: '' }))).toEqual({
      status: 'error',
      message: null,
      fieldError: LOGIN_COPY.emailMissing,
      email: '',
    });
    expect(await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane at example' }))).toEqual(
      {
        status: 'error',
        message: null,
        fieldError: LOGIN_COPY.emailInvalid,
        email: 'jane at example',
      },
    );
    expect(signInWithOtp).not.toHaveBeenCalled();
  });

  it('reports a rate limit and other failures in plain words', async () => {
    signInWithOtp.mockResolvedValueOnce({
      data: null,
      error: { status: 429, code: 'over_email_send_rate_limit', message: 'rate limited' },
    });
    expect(
      await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane@example.org' })),
    ).toMatchObject({ status: 'error', message: LOGIN_COPY.rateLimited });

    signInWithOtp.mockResolvedValueOnce({ data: null, error: { status: 500, message: 'down' } });
    expect(
      await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane@example.org' })),
    ).toMatchObject({ status: 'error', message: LOGIN_COPY.sendFailed });

    signInWithOtp.mockRejectedValueOnce(new Error('network'));
    expect(
      await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane@example.org' })),
    ).toMatchObject({ status: 'error', message: LOGIN_COPY.sendFailed });
  });

  it('says sign-in is not set up when Supabase is not configured', async () => {
    createClientMock.mockResolvedValue(null);
    expect(
      await requestMagicLink(INITIAL_LOGIN_STATE, form({ email: 'jane@example.org' })),
    ).toMatchObject({ status: 'error', message: LOGIN_COPY.notSetUp });
  });
});
