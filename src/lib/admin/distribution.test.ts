import { describe, expect, it } from 'vitest';

import { buildDonorProfile } from '@/lib/match/donor';
import { answerIssues } from '@/lib/match/questions';
import { scoreOrganization } from '@/lib/match/score';
import {
  DEFAULT_MATCH_SETTINGS,
  emptyVector,
  type Answers,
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

  it('reads the city back from the answers, version 1 rows included', () => {
    const stored = (answers: Record<string, string>) =>
      donorProfileFromStored({ answers, donor_vector: { 'cause.environment': 1 } });
    // Version 1 asked q2 only after My city.
    expect(stored({ q1: 'my_city', q2: 'ojai' }).city).toBe('Ojai');
    expect(stored({ q1: 'not_sure' }).city).toBeNull();
    // Version 2 asks q2 first; the city counts only with my_city, and Outside the county names none.
    expect(stored({ q2: 'ojai', q1: 'my_city' }).city).toBe('Ojai');
    expect(stored({ q2: 'ojai', q1: 'across_county' }).city).toBeNull();
    expect(stored({ q2: 'outside_county', q1: 'my_city' }).city).toBeNull();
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
  /** A complete version 2 answer set: the city question first, then q1 to q12. */
  const COMPLETE: Record<string, string> = {
    q2: 'ojai',
    q1: 'my_city',
    q3: 'culture',
    q4: 'whole_community',
    q5: 'kid_learns_instrument',
    q6: 'money',
    q7: 'no_preference',
    q8: 'people_stories',
    q9: 'give_and_go',
    q10: 'youth_orchestra',
    q11: 'disconnected',
    q12: 'over_years',
  };

  it('keeps only string option ids from a stored answer set', () => {
    expect(answersFrom({ q1: 'across_county', q2: 3, q3: null })).toEqual({ q1: 'across_county' });
    expect(answersFrom(null)).toEqual({});
    expect(answersFrom(['q1'])).toEqual({});
  });

  it('parses a pasted JSON answer set the quiz would send', () => {
    expect(parseAnswersJson(JSON.stringify(COMPLETE))).toEqual(COMPLETE);
    const outside = { ...COMPLETE, q2: 'outside_county', q1: 'my_city' };
    expect(parseAnswersJson(JSON.stringify(outside))).toEqual(outside);
  });

  it('refuses a pasted set POST /api/match would refuse, naming each problem', () => {
    const withoutCity: Record<string, string> = { ...COMPLETE };
    delete withoutCity.q2;
    expect(() => parseAnswersJson(JSON.stringify(withoutCity))).toThrow(
      'The quiz would not send these answers. q2 is not answered.',
    );
    expect(() => parseAnswersJson('{"q1": "across_county", "q6": "money"}')).toThrow(
      /^The quiz would not send these answers\. q2 is not answered\. q3 is not answered\./,
    );
    expect(() => parseAnswersJson(JSON.stringify({ ...COMPLETE, q2: 'malibu' }))).toThrow(
      'The quiz would not send these answers. q2 has no option malibu.',
    );
  });

  it('refuses JSON that is not an object of strings, in plain words', () => {
    expect(() => parseAnswersJson('{q1: across}')).toThrow(/not valid JSON/);
    expect(() => parseAnswersJson('["q1"]')).toThrow(/JSON object/);
    expect(() => parseAnswersJson('{}')).toThrow(/empty/);
    expect(() => parseAnswersJson('{"q1": 1}')).toThrow(/q1/);
  });

  it('suggests, for text that is not JSON, the start of a set the quiz would send', () => {
    let message = '';
    try {
      parseAnswersJson('{q1: across}');
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toMatch(
      /^The answers are not valid JSON\. Paste an object with an answer to all twelve questions, such as \{"q2": /,
    );
    // The example's answers are real options, the city question first; only the questions it
    // leaves to "the rest to q12" are missing.
    const example = JSON.parse(
      message.slice(message.indexOf('{'), message.indexOf('}') + 1),
    ) as Answers;
    expect(answerIssues(example).map((issue) => issue.message)).toEqual(
      ['q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q11', 'q12'].map(
        (id) => `${id} is not answered.`,
      ),
    );
  });
});
