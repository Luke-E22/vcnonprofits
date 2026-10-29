import { describe, expect, it } from 'vitest';
import { buildDonorProfile, normalizeGroups } from './donor';
import { OUTSIDE_COUNTY_OPTION_ID, QUESTION_BANK, questionById, type Question } from './questions';
import {
  DIMENSION_GROUP_NAMES,
  DIMENSION_GROUPS,
  DIMENSION_KEYS,
  emptyVector,
  type Answers,
  type MatchVector,
} from './types';
import { vector } from './test-helpers';

const FULL: Answers = {
  q2: 'outside_county',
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

describe('normalizeGroups', () => {
  it('scales each group to a max of 1 and leaves an all-zero group at zero', () => {
    const out = normalizeGroups(
      vector({ 'cause.youth': 2, 'cause.arts_culture': 1, 'giving.money': 0.5, 'size.small': 0 }),
    );
    expect(out['cause.youth']).toBe(1);
    expect(out['cause.arts_culture']).toBe(0.5);
    expect(out['giving.money']).toBe(1);
    expect(out['size.small']).toBe(0);
    expect(out['size.established']).toBe(0);
  });

  it('does not mutate its input', () => {
    const input = vector({ 'cause.youth': 2 });
    normalizeGroups(input);
    expect(input['cause.youth']).toBe(2);
  });
});

describe('buildDonorProfile', () => {
  it('normalizes every group to a max of 1', () => {
    const { vector: v } = buildDonorProfile(FULL);
    for (const group of DIMENSION_GROUP_NAMES) {
      const max = Math.max(...DIMENSION_GROUPS[group].map((k) => v[k]));
      expect(max, group).toBeCloseTo(1, 10);
    }
    expect(v['cause.arts_culture']).toBe(1);
    expect(v['cause.youth']).toBeLessThan(1);
    expect(v['cause.youth']).toBeGreaterThan(0);
  });

  it('sums option weights before normalizing', () => {
    // q3 culture (arts 1.0, education 0.3) + q4 whole_community (arts 0.3): arts 1.3, education 0.3.
    const { vector: v } = buildDonorProfile({ q3: 'culture', q4: 'whole_community' });
    expect(v['cause.arts_culture']).toBe(1);
    expect(v['cause.education']).toBeCloseTo(0.3 / 1.3, 10);
    expect(v['cause.community_civic']).toBeCloseTo(0.5 / 1.3, 10);
  });

  it('sets the city from q2 only when q1 is my_city', () => {
    expect(buildDonorProfile({ q2: 'ojai', q1: 'across_county' }).city).toBeNull();
    expect(buildDonorProfile({ q2: 'ojai', q1: 'greatest_need' }).city).toBeNull();
    expect(buildDonorProfile({ q2: 'ojai', q1: 'not_sure' }).city).toBeNull();
    expect(buildDonorProfile({ q2: 'ojai' }).city).toBeNull();
    expect(buildDonorProfile({ q2: 'ojai', q1: 'my_city' }).city).toBe('Ojai');
    expect(buildDonorProfile({ q1: 'my_city', q2: 'ojai' }).city).toBe('Ojai');
    expect(buildDonorProfile({ q1: 'my_city', q2: 'port_hueneme' }).city).toBe('Port Hueneme');
    expect(buildDonorProfile({ q1: 'my_city', q2: 'unincorporated_ventura_county' }).city).toBe(
      'Unincorporated Ventura County',
    );
  });

  it('leaves city null for Outside the county, even with my_city', () => {
    for (const q1 of ['my_city', 'across_county', 'greatest_need', 'not_sure']) {
      const profile = buildDonorProfile({ q2: OUTSIDE_COUNTY_OPTION_ID, q1 });
      expect(profile.city, q1).toBeNull();
    }
    // Outside the county adds no weight: the profile is the one q1 alone gives. Only the home
    // city tells the two apart.
    const outside = buildDonorProfile({ ...FULL, q2: OUTSIDE_COUNTY_OPTION_ID });
    const ventura = buildDonorProfile({ ...FULL, q2: 'ventura' });
    expect(outside.homeCity).toBeNull();
    expect(ventura.homeCity).toBe('Ventura');
    expect({ ...outside, homeCity: 'Ventura' }).toEqual(ventura);
  });

  it('leaves city null when q1 is my_city but q2 is unanswered or unknown', () => {
    expect(buildDonorProfile({ q1: 'my_city' }).city).toBeNull();
    expect(buildDonorProfile({ q1: 'my_city', q2: 'atlantis' }).city).toBeNull();
  });

  it('sets the home city from any county option in q2, whatever q1 is', () => {
    for (const q1 of ['my_city', 'across_county', 'greatest_need', 'not_sure', undefined]) {
      const answers: Answers = q1 ? { q2: 'ventura', q1 } : { q2: 'ventura' };
      expect(buildDonorProfile(answers).homeCity, String(q1)).toBe('Ventura');
    }
    expect(buildDonorProfile({ q2: 'ojai', q1: 'across_county' }).homeCity).toBe('Ojai');
    expect(buildDonorProfile({ q2: 'port_hueneme', q1: 'not_sure' }).homeCity).toBe('Port Hueneme');
    expect(
      buildDonorProfile({ q2: 'unincorporated_ventura_county', q1: 'greatest_need' }).homeCity,
    ).toBe('Unincorporated Ventura County');
  });

  it('leaves the home city null outside the county, without q2, or with an unknown option', () => {
    for (const q1 of ['my_city', 'across_county', 'greatest_need', 'not_sure']) {
      expect(buildDonorProfile({ q2: OUTSIDE_COUNTY_OPTION_ID, q1 }).homeCity, q1).toBeNull();
      expect(buildDonorProfile({ q1 }).homeCity, q1).toBeNull();
      expect(buildDonorProfile({ q2: 'atlantis', q1 }).homeCity, q1).toBeNull();
    }
  });

  it('does not change city, the vector or the countywide bonus (scoring stays SPEC 6.6)', () => {
    const across = buildDonorProfile({ ...FULL, q2: 'ventura' });
    expect(across.city).toBeNull();
    expect(across.homeCity).toBe('Ventura');
    expect(across.vector).toEqual(
      buildDonorProfile({ ...FULL, q2: OUTSIDE_COUNTY_OPTION_ID }).vector,
    );
    expect(across.countywideBonus).toBeCloseTo(0.4, 10);
    const near = buildDonorProfile({ ...FULL, q1: 'my_city', q2: 'ventura' });
    expect(near.city).toBe('Ventura');
    expect(near.homeCity).toBe('Ventura');
  });

  it('sums the countywide bonus from q1 and q8', () => {
    expect(buildDonorProfile({ q1: 'across_county' }).countywideBonus).toBeCloseTo(0.2, 10);
    expect(buildDonorProfile({ q8: 'county_plan' }).countywideBonus).toBeCloseTo(0.2, 10);
    expect(buildDonorProfile(FULL).countywideBonus).toBeCloseTo(0.4, 10);
    expect(buildDonorProfile({ q1: 'my_city', q2: 'ojai' }).countywideBonus).toBe(0);
  });

  it('ignores unknown questions and unknown option ids', () => {
    expect(buildDonorProfile({ q99: 'x', q6: 'telepathy' })).toEqual({
      vector: emptyVector(),
      city: null,
      homeCity: null,
      countywideBonus: 0,
    });
  });

  it('an empty answer set is the empty profile', () => {
    expect(buildDonorProfile({})).toEqual({
      vector: emptyVector(),
      city: null,
      homeCity: null,
      countywideBonus: 0,
    });
  });

  it('accepts a custom bank', () => {
    const bank = [QUESTION_BANK[5]];
    const { vector: v } = buildDonorProfile({ q6: 'both', q12: 'this_month' }, bank);
    expect(v['giving.money']).toBe(1);
    expect(v['giving.time']).toBe(1);
    expect(v['horizon.relief']).toBe(0);
  });
});

describe('saved version 1 answer sets', () => {
  /**
   * The version 1 bank as it was scored before October 28, 2026: q1 first, then the city question
   * shown only after my_city and without Outside the county, then q3 to q12 with today's weights.
   */
  function versionOneBank(): Question[] {
    const q1 = questionById('q1');
    const q2 = questionById('q2');
    if (!q1 || !q2) throw new Error('q1 or q2 missing');
    return [
      q1,
      {
        ...q2,
        prompt: 'Which city?',
        options: q2.options.filter((option) => option.id !== OUTSIDE_COUNTY_OPTION_ID),
        showIf: { q1: 'my_city' },
      },
      ...QUESTION_BANK.filter((question) => question.id !== 'q1' && question.id !== 'q2'),
    ];
  }

  /** A version 1 quiz_results.answers row from a donor who chose My city, then Oxnard. */
  const SAVED_MY_CITY: Answers = {
    q1: 'my_city',
    q2: 'oxnard',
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

  /** A version 1 row from a donor who chose Across the county, so q2 was never asked. */
  const SAVED_ACROSS_COUNTY: Answers = { ...FULL };
  delete SAVED_ACROSS_COUNTY.q2;

  function expectVector(actual: MatchVector, expected: Partial<MatchVector>) {
    for (const key of DIMENSION_KEYS) expect(actual[key], key).toBeCloseTo(expected[key] ?? 0, 10);
  }

  it('builds the profile the version 1 bank built, city and countywide bonus included', () => {
    const v1 = versionOneBank();
    expect(Object.keys(SAVED_ACROSS_COUNTY)).toHaveLength(11);
    for (const saved of [SAVED_MY_CITY, SAVED_ACROSS_COUNTY]) {
      expect(buildDonorProfile(saved)).toEqual(buildDonorProfile(saved, v1));
    }
  });

  it('keeps the city and the scaled vector of a My city row', () => {
    const profile = buildDonorProfile(SAVED_MY_CITY);
    expect(profile.city).toBe('Oxnard');
    expect(profile.homeCity).toBe('Oxnard');
    expect(profile.countywideBonus).toBe(0);
    // Cause sums before scaling: basic needs 4.4, economic opportunity 0.9, health 0.4, youth 0.2.
    expectVector(profile.vector, {
      'cause.basic_needs': 1,
      'cause.economic_opportunity': 0.9 / 4.4,
      'cause.health': 0.4 / 4.4,
      'cause.youth': 0.2 / 4.4,
      'beneficiary.adults_families': 1,
      'giving.money': 1,
      'giving.time': 0.7 / 1.2,
      'horizon.relief': 1,
      'size.small': 1,
    });
  });

  it('keeps no city and both countywide bonuses for an Across the county row without q2', () => {
    const profile = buildDonorProfile(SAVED_ACROSS_COUNTY);
    expect(profile.city).toBeNull();
    // No q2, so no home city: only countywide Featured organizations reach this donor.
    expect(profile.homeCity).toBeNull();
    expect(profile.countywideBonus).toBeCloseTo(0.4, 10);
    expect(profile).toEqual(buildDonorProfile(FULL));
  });
});
