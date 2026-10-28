import { describe, expect, it } from 'vitest';

import { buildDonorProfile } from '@/lib/match/donor';
import { scoreOrganization } from '@/lib/match/score';
import {
  DEFAULT_MATCH_SETTINGS,
  emptyVector,
  type MatchVector,
  type OrgCandidate,
} from '@/lib/match/types';

import {
  answersFrom,
  donorProfileFromStored,
  featuredEligible,
  parseAnswersJson,
  scoreDistribution,
  type StoredQuizResult,
} from './distribution';
import { percent } from './rows';

function vector(values: Partial<MatchVector>): MatchVector {
  return { ...emptyVector(), ...values };
}

function org(overrides: Partial<OrgCandidate> & Pick<OrgCandidate, 'id' | 'name'>): OrgCandidate {
  return {
    slug: overrides.id,
    city_normalized: 'Ventura',
    cities_served: [],
    countywide: true,
    featured_active: false,
    founding_partner: false,
    donor_match_eligible: true,
    irs_status: 'active',
    vector: vector({}),
    ...overrides,
  };
}

/** An arts organization and an economic opportunity organization, both Featured. */
const ARTS = org({
  id: 'arts',
  name: 'Arts Org',
  featured_active: true,
  vector: vector({
    'cause.arts_culture': 1,
    'beneficiary.community': 1,
    'giving.money': 1,
    'horizon.build': 1,
    'size.small': 1,
  }),
});
const JOBS = org({
  id: 'jobs',
  name: 'Jobs Org',
  featured_active: true,
  vector: vector({
    'cause.economic_opportunity': 1,
    'beneficiary.adults_families': 1,
    'giving.money': 1,
    'horizon.build': 1,
    'size.small': 1,
  }),
});
const ORGANIC = org({ id: 'organic', name: 'Organic Org', vector: vector({ 'cause.health': 1 }) });
const HIDDEN_FEATURED = org({
  id: 'hidden',
  name: 'Hidden Featured',
  featured_active: true,
  irs_status: 'revoked',
});

/** Donor vectors stored as the API writes them: each group already scaled. */
const ARTS_DONOR: StoredQuizResult = {
  answers: { q1: 'across_county' },
  donor_vector: {
    'cause.arts_culture': 1,
    'beneficiary.community': 1,
    'giving.money': 1,
    'horizon.build': 1,
    'size.small': 1,
  },
  featured_org_ids: ['arts'],
};
const JOBS_DONOR: StoredQuizResult = {
  answers: {},
  donor_vector: {
    'cause.economic_opportunity': 1,
    'beneficiary.adults_families': 1,
    'giving.money': 1,
    'horizon.build': 1,
    'size.small': 1,
  },
  featured_org_ids: ['jobs'],
};
const NO_FEATURED: StoredQuizResult = {
  answers: {},
  donor_vector: { 'cause.health': 1, 'giving.money': 1 },
  featured_org_ids: [],
};

describe('donorProfileFromStored', () => {
  it('uses the stored vector, and the city and countywide bonus from the answers', () => {
    const profile = donorProfileFromStored(ARTS_DONOR);
    expect(profile.vector['cause.arts_culture']).toBe(1);
    expect(profile.vector['cause.education']).toBe(0);
    expect(profile.countywideBonus).toBeCloseTo(0.2);
    expect(profile.city).toBeNull();
  });

  it('reads the city back from the answers', () => {
    const profile = donorProfileFromStored({
      answers: { q1: 'my_city', q2: 'ojai' },
      donor_vector: { 'cause.environment': 1 },
    });
    expect(profile.city).toBe('Ojai');
  });

  it('rebuilds the vector from the answers when none was stored', () => {
    const answers = { q3: 'culture', q6: 'money' };
    const profile = donorProfileFromStored({ answers, donor_vector: null });
    expect(profile.vector).toEqual(buildDonorProfile(answers).vector);
  });
});

describe('scoreDistribution', () => {
  const results = [ARTS_DONOR, ARTS_DONOR, JOBS_DONOR, NO_FEATURED];

  it('lists only organizations with a live Featured placement that can be scored', () => {
    expect(featuredEligible([ARTS, JOBS, ORGANIC, HIDDEN_FEATURED]).map((o) => o.id)).toEqual([
      'arts',
      'jobs',
    ]);
  });

  it('counts Featured appearances and threshold clearances over the sample', () => {
    const rows = scoreDistribution(
      [JOBS, ORGANIC, ARTS, HIDDEN_FEATURED],
      results,
      DEFAULT_MATCH_SETTINGS,
    );
    expect(rows.map((row) => row.name)).toEqual(['Arts Org', 'Jobs Org']);

    const arts = rows[0];
    expect(arts.sample).toBe(4);
    expect(arts.shownFeatured).toBe(2);
    // The two arts donors score it high; the jobs donor shares giving, horizon and size (0.35);
    // the health donor shares only giving.money.
    const expected = results.filter(
      (result) =>
        scoreOrganization(donorProfileFromStored(result), ARTS, DEFAULT_MATCH_SETTINGS) >=
        DEFAULT_MATCH_SETTINGS.featured_min_score,
    ).length;
    expect(arts.clearedThreshold).toBe(expected);
    expect(arts.clearedThreshold).toBe(3);

    const jobs = rows[1];
    expect(jobs.shownFeatured).toBe(1);
    expect(jobs.clearedThreshold).toBe(3);
    expect(percent(jobs.shownFeatured, jobs.sample)).toBe('25%');
    expect(percent(arts.clearedThreshold, arts.sample)).toBe('75%');
  });

  it('applies a higher threshold from the settings', () => {
    const strict = { ...DEFAULT_MATCH_SETTINGS, featured_min_score: 0.9 };
    const [arts, jobs] = scoreDistribution([ARTS, JOBS], results, strict);
    expect(arts.clearedThreshold).toBe(2);
    expect(jobs.clearedThreshold).toBe(1);
  });

  it('gives zeros for an empty sample', () => {
    const [arts] = scoreDistribution([ARTS], [], DEFAULT_MATCH_SETTINGS);
    expect(arts).toMatchObject({ shownFeatured: 0, clearedThreshold: 0, sample: 0 });
    expect(percent(0, 0)).toBe('0%');
  });
});

describe('answer parsing', () => {
  it('keeps only string option ids from a stored answer set', () => {
    expect(answersFrom({ q1: 'across_county', q2: 3, q3: null })).toEqual({ q1: 'across_county' });
    expect(answersFrom(null)).toEqual({});
    expect(answersFrom(['q1'])).toEqual({});
  });

  it('parses a pasted JSON answer set', () => {
    expect(parseAnswersJson('{"q1": "across_county", "q6": "money"}')).toEqual({
      q1: 'across_county',
      q6: 'money',
    });
  });

  it('refuses JSON that is not an object of strings, in plain words', () => {
    expect(() => parseAnswersJson('{q1: across}')).toThrow(/not valid JSON/);
    expect(() => parseAnswersJson('["q1"]')).toThrow(/JSON object/);
    expect(() => parseAnswersJson('{}')).toThrow(/empty/);
    expect(() => parseAnswersJson('{"q1": 1}')).toThrow(/q1/);
  });
});
