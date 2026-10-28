// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { emailRateLimiter } from '@/app/api/match/rate-limit';
import {
  EMAIL_FAILED_MESSAGE,
  EMAIL_INVALID_MESSAGE,
  EMAIL_MATCHES_INITIAL_STATE,
  EMAIL_MISSING_RESULT_MESSAGE,
  EMAIL_NOT_SET_UP_MESSAGE,
  EMAIL_RATE_LIMITED_MESSAGE,
  EMAIL_SENT_MESSAGE,
} from '@/components/match/email-state';
import { toMatchResultOrganization } from '@/lib/data/shared';
import { makeOrganization } from '@/lib/data/test-helpers';
import type { MatchResultOrganization } from '@/lib/data/types';
import type { Organization, QuizResult } from '@/lib/supabase/types';

const mocks = vi.hoisted(() => ({
  data: {
    getQuizResult: vi.fn(),
    getOrganizationsByIds: vi.fn(),
    getPublicSettings: vi.fn(),
  },
  isPreviewMode: vi.fn(() => true),
  createAdminClient: vi.fn(),
  sendEmail: vi.fn(),
  headers: vi.fn(async () => new Headers({ 'x-forwarded-for': '203.0.113.50' })),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/headers', () => ({ headers: mocks.headers }));
vi.mock('@/lib/data', () => ({ data: mocks.data, isPreviewMode: mocks.isPreviewMode }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/email', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/email')>()),
  sendEmail: mocks.sendEmail,
}));

import { emailMyMatches } from './actions';

const RESULT_ID = '2ad0e2be-e217-4682-b031-145ac3fa2b41';

function org(index: number, extra: Partial<Organization> = {}) {
  return toMatchResultOrganization(
    makeOrganization({
      ein: String(200000000 + index),
      slug: `org-${index}`,
      name: `Organization ${index}`,
      city_normalized: 'Ojai',
      match_vector: { 'cause.environment': 1, 'giving.money': 1 },
      ...extra,
    }),
  );
}

const FEATURED = org(1, {
  name: 'Startup Ventura',
  slug: 'startup-ventura',
  founding_partner: true,
});
const ORGS: MatchResultOrganization[] = [FEATURED, ...[2, 3, 4, 5].map((i) => org(i))];

const RESULT: QuizResult = {
  id: RESULT_ID,
  answers: { q1: 'not_sure', q3: 'place', q10: 'river_cleanup' },
  question_bank_version: 1,
  donor_vector: {},
  result_org_ids: ORGS.map((o) => o.id),
  featured_org_ids: [FEATURED.id],
  email: null,
  created_at: '2026-10-28T10:00:00Z',
  updated_at: '2026-10-28T10:00:00Z',
};

function form(email: string, resultId: string = RESULT_ID): FormData {
  const data = new FormData();
  data.set('email', email);
  data.set('resultId', resultId);
  return data;
}

function submit(email: string, resultId?: string) {
  return emailMyMatches(EMAIL_MATCHES_INITIAL_STATE, form(email, resultId));
}

function fakeAdmin(error: { message: string } | null = null) {
  const eq = vi.fn(async () => ({ error }));
  const update = vi.fn(() => ({ eq }));
  const from = vi.fn(() => ({ update }));
  return { client: { from }, from, update, eq };
}

beforeEach(() => {
  emailRateLimiter().reset();
  mocks.data.getQuizResult.mockReset().mockResolvedValue(RESULT);
  mocks.data.getOrganizationsByIds
    .mockReset()
    .mockImplementation(async (ids: string[]) =>
      ids.map((id) => ORGS.find((o) => o.id === id)).filter(Boolean),
    );
  mocks.data.getPublicSettings.mockReset().mockResolvedValue({ 'match.results_count': 3 });
  mocks.isPreviewMode.mockReset().mockReturnValue(true);
  mocks.createAdminClient.mockReset();
  mocks.sendEmail.mockReset().mockResolvedValue({ sent: true, id: 'email-1' });
});

describe('emailMyMatches', () => {
  it.each([
    ['an empty field', ''],
    ['no at sign', 'donor.example.com'],
    ['no domain dot', 'donor@example'],
    ['a space inside', 'don or@example.com'],
    ['two at signs', 'donor@@example.com'],
    ['an address over 254 characters', `${'a'.repeat(250)}@example.com`],
  ])('refuses %s with a text error and sends nothing', async (_label, email) => {
    const state = await submit(email);
    expect(state.status).toBe('invalid');
    expect(state.message).toBe(EMAIL_INVALID_MESSAGE);
    expect(state.email).toBe(email.trim());
    expect(mocks.sendEmail).not.toHaveBeenCalled();
    expect(mocks.data.getQuizResult).not.toHaveBeenCalled();
  });

  it('refuses a result id that is not a UUID', async () => {
    const state = await submit('donor@example.com', '../../etc/passwd');
    expect(state).toMatchObject({ status: 'error', message: EMAIL_MISSING_RESULT_MESSAGE });
    expect(mocks.data.getQuizResult).not.toHaveBeenCalled();
  });

  it('says so when the result is gone', async () => {
    mocks.data.getQuizResult.mockResolvedValue(null);
    const state = await submit('donor@example.com');
    expect(state).toMatchObject({ status: 'error', message: EMAIL_MISSING_RESULT_MESSAGE });
    expect(mocks.sendEmail).not.toHaveBeenCalled();
  });

  it('sends the three matches with the Featured tag and the disclosure line', async () => {
    const state = await submit('  donor@example.com ');
    expect(state).toEqual({
      status: 'sent',
      message: EMAIL_SENT_MESSAGE,
      detail: null,
      email: 'donor@example.com',
    });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(1);
    const message = mocks.sendEmail.mock.calls[0]?.[0];
    expect(message.to).toBe('donor@example.com');
    expect(message.subject).toBe('Your Donor Match results');
    expect(message.text).toContain('Startup Ventura');
    expect(message.text).toContain('Organization 2');
    expect(message.text).toContain('Organization 3');
    // Only the three shown results go out, not the five more.
    expect(message.text).not.toContain('Organization 4');
    // The Featured Tag joins the city line of the Featured placement, and only that one. The
    // disclosure sentence also says "Featured", so the tag is matched in its own form.
    expect(message.text.match(/Ojai, Featured/g)).toHaveLength(1);
    expect(message.text.match(/^Ojai$/gm)).toHaveLength(2);
    expect(message.html.match(/>Featured<\/span>/g)).toHaveLength(1);
    expect(message.text).toContain(
      'Featured organizations are coalition members that support Ventura County Nonprofits. Every result also had to match your answers.',
    );
    expect(message.text).toContain(`/match/results/${RESULT_ID}`);
    expect(message.text).toContain('/directory/startup-ventura');
    expect(message.text).toContain('Why this matched: Environment');
  });

  it('sends no Featured Tag when the result had no Featured placement', async () => {
    mocks.data.getQuizResult.mockResolvedValue({ ...RESULT, featured_org_ids: [] });
    expect((await submit('donor@example.com')).status).toBe('sent');
    const message = mocks.sendEmail.mock.calls[0]?.[0];
    expect(message.text).not.toMatch(/, Featured/);
    expect(message.html).not.toMatch(/>Featured<\/span>/);
    // The disclosure still goes out with every send.
    expect(message.text).toContain('Featured organizations are coalition members');
  });

  it('does not store the address in preview mode, where no data-layer write exists', async () => {
    await submit('donor@example.com');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('stores the address on the quiz result through the service role after sending', async () => {
    mocks.isPreviewMode.mockReturnValue(false);
    const admin = fakeAdmin();
    mocks.createAdminClient.mockReturnValue(admin.client);
    const state = await submit('donor@example.com');
    expect(state.status).toBe('sent');
    expect(admin.from).toHaveBeenCalledWith('quiz_results');
    expect(admin.update).toHaveBeenCalledWith({ email: 'donor@example.com' });
    expect(admin.eq).toHaveBeenCalledWith('id', RESULT_ID);
  });

  it('still reports the send when storing the address fails, and logs it', async () => {
    mocks.isPreviewMode.mockReturnValue(false);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    mocks.createAdminClient.mockReturnValue(fakeAdmin({ message: 'denied' }).client);
    expect((await submit('donor@example.com')).status).toBe('sent');
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it('says email is not set up, and stores nothing, when Resend is not configured', async () => {
    mocks.isPreviewMode.mockReturnValue(false);
    mocks.sendEmail.mockResolvedValue({ skipped: true, reason: 'RESEND_API_KEY is not set' });
    const state = await submit('donor@example.com');
    expect(state.status).toBe('not_sent');
    expect(state.message).toBe(EMAIL_NOT_SET_UP_MESSAGE);
    expect(state.detail).toMatch(/not stored/);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('reports a failed send with an alert message and stores nothing', async () => {
    mocks.isPreviewMode.mockReturnValue(false);
    mocks.sendEmail.mockResolvedValue({ error: 'Resend said no' });
    const state = await submit('donor@example.com');
    expect(state).toMatchObject({ status: 'error', message: EMAIL_FAILED_MESSAGE });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('reports a failed result read without the details', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    mocks.data.getQuizResult.mockRejectedValue(new Error('connection reset'));
    const state = await submit('donor@example.com');
    expect(state).toMatchObject({ status: 'error', message: EMAIL_FAILED_MESSAGE });
    error.mockRestore();
  });

  it('limits one address to five sends in ten minutes', async () => {
    for (let i = 0; i < 5; i += 1) {
      expect((await submit(`donor${i}@example.com`)).status).toBe('sent');
    }
    const state = await submit('donor9@example.com');
    expect(state).toMatchObject({ status: 'error', message: EMAIL_RATE_LIMITED_MESSAGE });
    expect(mocks.sendEmail).toHaveBeenCalledTimes(5);
  });
});
