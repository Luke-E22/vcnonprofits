import { describe, expect, it } from 'vitest';
import { buildDonorProfile, normalizeGroups } from './donor';
import { QUESTION_BANK } from './questions';
import { DIMENSION_GROUP_NAMES, DIMENSION_GROUPS, emptyVector, type Answers } from './types';
import { vector } from './test-helpers';

const FULL: Answers = {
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

  it('ignores q2 unless q1 is my_city', () => {
    expect(buildDonorProfile({ q1: 'across_county', q2: 'ojai' }).city).toBeNull();
    expect(buildDonorProfile({ q2: 'ojai' }).city).toBeNull();
    expect(buildDonorProfile({ q1: 'my_city', q2: 'ojai' }).city).toBe('Ojai');
    expect(buildDonorProfile({ q1: 'my_city', q2: 'port_hueneme' }).city).toBe('Port Hueneme');
    expect(buildDonorProfile({ q1: 'my_city', q2: 'unincorporated_ventura_county' }).city).toBe(
      'Unincorporated Ventura County',
    );
  });

  it('leaves city null when q1 is my_city but q2 is unanswered or unknown', () => {
    expect(buildDonorProfile({ q1: 'my_city' }).city).toBeNull();
    expect(buildDonorProfile({ q1: 'my_city', q2: 'atlantis' }).city).toBeNull();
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
      countywideBonus: 0,
    });
  });

  it('an empty answer set is the empty profile', () => {
    expect(buildDonorProfile({})).toEqual({
      vector: emptyVector(),
      city: null,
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
