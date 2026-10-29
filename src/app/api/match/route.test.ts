// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  DEFAULT_MATCH_SETTINGS,
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  QUESTION_BANK_VERSION,
  runMatch,
  STARTUP_VENTURA_EIN,
  type OrgCandidate,
} from '@/lib/match';
import { makeOrg, vector } from '@/lib/match/test-helpers';

const dataMock = vi.hoisted(() => ({
  getPublicSettings: vi.fn(),
  getMatchCandidates: vi.fn(),
  saveQuizResult: vi.fn(),
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ data: dataMock }));

import {
  INVALID_ANSWERS_MESSAGE,
  MATCH_FAILED_MESSAGE,
  MAX_BODY_LENGTH,
  RATE_LIMITED_MESSAGE,
} from './messages';
import { matchRateLimiter } from './rate-limit';
import { POST, runtime } from './route';

const SAVED_ID = '2ad0e2be-e217-4682-b031-145ac3fa2b41';

// Bank version 2: every donor answers the city question (q2) first. This donor names a city but
// chose Across the county, so no city is scored.
const ARTS = {
  q2: 'ventura',
  q1: 'across_county',
  q3: 'culture',
  q4: 'children_teens',
  q5: 'kid_learns_instrument',
  q6: 'events',
  q7: 'established',
  q8: 'county_plan',
  q9: 'volunteer_events',
  q10: 'youth_orchestra',
  q11: 'not_enough_for_kids',
  q12: 'over_years',
};

const BASIC_NEEDS_IN_OXNARD = {
  q2: 'oxnard',
  q1: 'my_city',
  q3: 'immediate_help',
  q4: 'adults_families',
  q5: 'family_groceries',
  q6: 'both',
  q7: 'small',
  q8: 'people_stories',
  q9: 'give_and_go',
  q10: 'shelter_beds',
  q11: 'cost_of_living',
  q12: 'this_month',
};

function foundingPartner(name: string, ein: string): OrgCandidate {
  const seed = FOUNDING_PARTNER_VECTORS[ein];
  if (!seed) throw new Error(`No vector for ${ein}`);
  return makeOrg({
    name,
    founding_partner: true,
    featured_active: true,
    countywide: true,
    vector: seed,
  });
}

function candidates(): OrgCandidate[] {
  return [
    foundingPartner('New West Symphony', NEW_WEST_SYMPHONY_EIN),
    foundingPartner('Startup Ventura', STARTUP_VENTURA_EIN),
    makeOrg({
      name: 'Youth Music Project',
      vector: vector({
        'cause.arts_culture': 1,
        'cause.youth': 0.8,
        'beneficiary.children': 1,
        'giving.events': 1,
        'giving.money': 1,
        'horizon.build': 0.8,
        'size.established': 1,
      }),
    }),
    makeOrg({
      name: 'County Food Share',
      city_normalized: 'Oxnard',
      vector: vector({
        'cause.basic_needs': 1,
        'beneficiary.adults_families': 0.7,
        'giving.money': 1,
        'horizon.relief': 0.9,
        'size.small': 1,
      }),
    }),
    ...Array.from({ length: 8 }, (_, i) =>
      makeOrg({
        name: `Arts Group ${i + 1}`,
        vector: vector({
          'cause.arts_culture': 1 - i * 0.05,
          'beneficiary.community': 0.6,
          'giving.money': 1,
          'horizon.build': 0.8,
          'size.small': 0.5,
          'size.established': 0.5,
        }),
      }),
    ),
    makeOrg({ name: 'Ineligible Foundation', donor_match_eligible: false }),
  ];
}

function post(body: unknown, ip = '203.0.113.7'): Request {
  return new Request('http://localhost:3300/api/match', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

let pool: OrgCandidate[];

beforeEach(() => {
  matchRateLimiter().reset();
  pool = candidates();
  dataMock.getPublicSettings.mockReset().mockResolvedValue({
    'match.results_count': 3,
    'match.featured_max_slots': 2,
    'match.featured_min_score': 0.3,
    'match.city_penalty': 0.5,
  });
  dataMock.getMatchCandidates.mockReset().mockResolvedValue(pool);
  dataMock.saveQuizResult.mockReset().mockResolvedValue({ id: SAVED_ID });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('POST /api/match', () => {
  it('runs on the Node.js runtime', () => {
    expect(runtime).toBe('nodejs');
  });

  it('scores valid answers, saves the result with the bank version and returns its id', async () => {
    const response = await POST(post({ answers: ARTS }));
    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({ id: SAVED_ID });
    expect(response.headers.get('cache-control')).toBe('no-store');

    expect(dataMock.getPublicSettings).toHaveBeenCalledWith([
      'match.results_count',
      'match.featured_max_slots',
      'match.featured_min_score',
      'match.city_penalty',
    ]);
    expect(dataMock.saveQuizResult).toHaveBeenCalledTimes(1);
    const saved = dataMock.saveQuizResult.mock.calls[0]?.[0];
    expect(saved.questionBankVersion).toBe(QUESTION_BANK_VERSION);
    expect(saved.email).toBeNull();
    expect(saved.answers).toEqual(ARTS);
    expect(saved.donorVector['cause.arts_culture']).toBe(1);
  });

  it('saves the Featured ids from assembly, the shown results and then the five more', async () => {
    await POST(post({ answers: ARTS }));
    const saved = dataMock.saveQuizResult.mock.calls[0]?.[0];
    const expected = runMatch(ARTS, pool, DEFAULT_MATCH_SETTINGS);

    expect(saved.featuredOrgIds).toEqual(expected.featuredOrgIds);
    expect(saved.featuredOrgIds.length).toBeGreaterThan(0);
    expect(saved.resultOrgIds).toEqual([
      ...expected.resultOrgIds,
      ...expected.more.map((entry) => entry.org.id),
    ]);
    expect(saved.resultOrgIds).toHaveLength(3 + 5);
    // The shown count travels with the list, so the results page splits it as it was assembled.
    expect(saved.shownCount).toBe(expected.resultOrgIds.length);
    expect(saved.shownCount).toBe(3);

    // Featured placements lead the shown results and at least one shown result is organic.
    const shown: string[] = saved.resultOrgIds.slice(0, 3);
    expect(shown.slice(0, saved.featuredOrgIds.length)).toEqual(saved.featuredOrgIds);
    const featuredIds = new Set(pool.filter((org) => org.founding_partner).map((org) => org.id));
    expect(shown.some((id) => !featuredIds.has(id))).toBe(true);
    // The five more are organic only.
    for (const id of saved.resultOrgIds.slice(3)) expect(featuredIds.has(id)).toBe(false);
    // An ineligible organization is never scored.
    const ineligible = pool.find((org) => !org.donor_match_eligible);
    expect(saved.resultOrgIds).not.toContain(ineligible?.id);
  });

  it('orders equal scores the same way on every post, verified first, and not by name', async () => {
    const twin = vector({
      'cause.arts_culture': 1,
      'beneficiary.community': 0.6,
      'giving.money': 1,
      'horizon.build': 0.8,
    });
    const names = ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel'];
    const twins = names.map((name, i) =>
      makeOrg({ id: `tie-${i + 1}`, slug: `tie-${i + 1}`, name, vector: twin }),
    );
    const verifiedTwin = makeOrg({
      id: 'tie-9',
      slug: 'tie-9',
      name: 'India',
      verified: true,
      vector: twin,
    });
    dataMock.getMatchCandidates.mockResolvedValue([...twins, verifiedTwin]);

    // These test ids differ only in their last character, and for some answer sets the tie-break
    // hash (tieBreakKey) then keeps them in name order or a rotation of it: forwards for Outside
    // the county or Camarillo, backwards for Thousand Oaks or Ventura. Real ids are UUIDs. This
    // donor names Fillmore, which gives a mixed order.
    const answers = { ...ARTS, q2: 'fillmore' };
    await POST(post({ answers }));
    // The same answers with their keys in another order are the same donor.
    await POST(post({ answers: Object.fromEntries(Object.entries(answers).reverse()) }));
    const [first, second] = dataMock.saveQuizResult.mock.calls.map(
      (call) => call[0].resultOrgIds as string[],
    );
    expect(first).toHaveLength(3 + 5);
    expect(second).toEqual(first);
    expect(first?.[0]).toBe('tie-9');
    // Not in name order, forwards or backwards, from any starting name: a rotation of either order
    // steps down at most once, or up at most once.
    const tiedNames = (first ?? []).slice(1).map((id) => twins.find((org) => org.id === id)?.name);
    const steps = tiedNames
      .slice(1)
      .map((name, i) => String(name).localeCompare(String(tiedNames[i])));
    expect(steps.filter((step) => step < 0).length).toBeGreaterThanOrEqual(2);
    expect(steps.filter((step) => step > 0).length).toBeGreaterThanOrEqual(2);
  });

  it('accepts the city question with Near where I live', async () => {
    const response = await POST(post({ answers: BASIC_NEEDS_IN_OXNARD }));
    expect(response.status).toBe(201);
    const saved = dataMock.saveQuizResult.mock.calls[0]?.[0];
    expect(saved.answers.q2).toBe('oxnard');
    expect(saved.resultOrgIds.slice(0, 3)).toContain(
      pool.find((org) => org.name === 'County Food Share')?.id,
    );
  });

  it('accepts Outside the county and a city with any q1, scoring neither as a city', async () => {
    // Outside the county with Near where I live scores with no city and so no city penalty, and
    // Oxnard with Across the county names no city either.
    const noCity = runMatch({ ...BASIC_NEEDS_IN_OXNARD, q2: 'outside_county' }, pool);
    expect(noCity.donor.city).toBeNull();
    const outside = await POST(
      post({ answers: { ...BASIC_NEEDS_IN_OXNARD, q2: 'outside_county' } }),
    );
    expect(outside.status).toBe(201);
    const cityAcrossCounty = await POST(post({ answers: { ...ARTS, q2: 'oxnard' } }));
    expect(cityAcrossCounty.status).toBe(201);

    const [first, second] = dataMock.saveQuizResult.mock.calls.map((call) => call[0]);
    expect(first.answers.q2).toBe('outside_county');
    expect(first.resultOrgIds).toEqual([
      ...noCity.resultOrgIds,
      ...noCity.more.map((entry) => entry.org.id),
    ]);
    expect(second.answers.q2).toBe('oxnard');
    expect(runMatch(second.answers, pool).donor.city).toBeNull();
  });

  it('uses the stored settings when they are valid', async () => {
    dataMock.getPublicSettings.mockResolvedValue({
      'match.results_count': 4,
      'match.featured_max_slots': 1,
      'match.featured_min_score': '0.3',
      'match.city_penalty': 0.5,
    });
    await POST(post({ answers: ARTS }));
    const saved = dataMock.saveQuizResult.mock.calls[0]?.[0];
    expect(saved.featuredOrgIds).toHaveLength(1);
    expect(saved.resultOrgIds).toHaveLength(4 + 5);
    expect(saved.shownCount).toBe(4);
  });

  it('falls back to the default settings when the read fails or a value is out of range', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    dataMock.getPublicSettings.mockRejectedValueOnce(new Error('settings down'));
    expect((await POST(post({ answers: ARTS }))).status).toBe(201);
    expect(dataMock.saveQuizResult.mock.calls[0]?.[0].resultOrgIds).toHaveLength(3 + 5);

    dataMock.getPublicSettings.mockResolvedValueOnce({
      'match.results_count': 0,
      'match.featured_max_slots': 'two',
      'match.featured_min_score': 7,
    });
    expect((await POST(post({ answers: ARTS }))).status).toBe(201);
    const saved = dataMock.saveQuizResult.mock.calls[1]?.[0];
    expect(saved.resultOrgIds).toHaveLength(3 + 5);
    expect(saved.featuredOrgIds).toEqual(runMatch(ARTS, pool).featuredOrgIds);
  });

  it.each([
    ['a body that is not JSON', 'not json'],
    ['a body without answers', {}],
    ['an extra top-level field', { answers: ARTS, email: 'a@example.com' }],
    ['a missing answer', { answers: { ...ARTS, q7: undefined } }],
    ['an unknown option', { answers: { ...ARTS, q3: 'space_travel' } }],
    ['an unknown question', { answers: { ...ARTS, q13: 'this_month' } }],
    ['a body without the city question', { answers: { ...ARTS, q2: undefined } }],
    ['Near where I live without a city', { answers: { ...BASIC_NEEDS_IN_OXNARD, q2: undefined } }],
    ['a city that is not an option', { answers: { ...BASIC_NEEDS_IN_OXNARD, q2: 'malibu' } }],
    ['a non-string answer', { answers: { ...ARTS, q12: 3 } }],
    ['answers as an array', { answers: ['across_county'] }],
  ])('returns 400 for %s', async (_label, body) => {
    const response = await POST(post(body));
    expect(response.status).toBe(400);
    const json = await response.json();
    expect(json.error).toBe(INVALID_ANSWERS_MESSAGE);
    expect(dataMock.saveQuizResult).not.toHaveBeenCalled();
    expect(dataMock.getMatchCandidates).not.toHaveBeenCalled();
  });

  it('names the problem in plain words', async () => {
    const response = await POST(post({ answers: { ...ARTS, q3: 'space_travel', q12: undefined } }));
    const json = await response.json();
    expect(json.issues).toEqual(['q3 has no option space_travel.', 'q12 is not answered.']);

    const withoutCity = await POST(post({ answers: { ...ARTS, q2: undefined } }));
    expect(withoutCity.status).toBe(400);
    expect((await withoutCity.json()).issues).toEqual(['q2 is not answered.']);
  });

  it('returns 400 for a body over the size limit, even when the answers inside are valid', async () => {
    // Valid JSON with valid answers, padded with trailing whitespace past MAX_BODY_LENGTH, so only
    // the size check can refuse it.
    const valid = JSON.stringify({ answers: ARTS });
    const padded = valid + ' '.repeat(MAX_BODY_LENGTH + 1 - valid.length);
    expect(JSON.parse(padded)).toEqual({ answers: ARTS });
    const response = await POST(post(padded));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe(INVALID_ANSWERS_MESSAGE);
    expect(dataMock.getMatchCandidates).not.toHaveBeenCalled();

    // The same answers at exactly the limit are scored.
    const atLimit = valid + ' '.repeat(MAX_BODY_LENGTH - valid.length);
    expect((await POST(post(atLimit))).status).toBe(201);
  });

  it('returns 500 with a plain message and no stack when scoring or saving fails', async () => {
    const errorLog = vi.spyOn(console, 'error').mockImplementation(() => {});
    dataMock.saveQuizResult.mockRejectedValueOnce(new Error('quiz_results insert failed: boom'));
    const response = await POST(post({ answers: ARTS }));
    expect(response.status).toBe(500);
    const text = await response.text();
    expect(JSON.parse(text)).toEqual({ error: MATCH_FAILED_MESSAGE });
    expect(text).not.toMatch(/boom|at |Error/);
    expect(errorLog).toHaveBeenCalled();

    dataMock.getMatchCandidates.mockRejectedValueOnce(new Error('rpc down'));
    expect((await POST(post({ answers: ARTS }))).status).toBe(500);
  });

  it('rate limits one address to 30 quizzes a minute and leaves others alone', async () => {
    for (let i = 0; i < 30; i += 1) {
      expect((await POST(post({ answers: ARTS }, '198.51.100.1'))).status).toBe(201);
    }
    const limited = await POST(post({ answers: ARTS }, '198.51.100.1'));
    expect(limited.status).toBe(429);
    expect(await limited.json()).toEqual({ error: RATE_LIMITED_MESSAGE });
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(0);

    expect((await POST(post({ answers: ARTS }, '198.51.100.2'))).status).toBe(201);
  });
});
