import { describe, expect, it } from 'vitest';
import {
  cosine,
  isEligible,
  SCORE_WEIGHTS,
  scoreBreakdown,
  scoreOrganization,
  servesCity,
} from './score';
import {
  CAUSE_DIMENSION_KEYS,
  DEFAULT_MATCH_SETTINGS,
  DIMENSION_GROUPS,
  emptyVector,
} from './types';
import { makeDonor, makeOrg, vector } from './test-helpers';

describe('cosine', () => {
  it('is 1 for identical and for proportional vectors', () => {
    const a = vector({ 'cause.youth': 0.5, 'cause.education': 0.25 });
    const b = vector({ 'cause.youth': 1, 'cause.education': 0.5 });
    expect(cosine(a, a, CAUSE_DIMENSION_KEYS)).toBeCloseTo(1, 10);
    expect(cosine(a, b, CAUSE_DIMENSION_KEYS)).toBeCloseTo(1, 10);
  });

  it('is 0 for orthogonal vectors and when either side is all zeros', () => {
    const a = vector({ 'cause.youth': 1 });
    const b = vector({ 'cause.animals': 1 });
    expect(cosine(a, b, CAUSE_DIMENSION_KEYS)).toBe(0);
    expect(cosine(a, emptyVector(), CAUSE_DIMENSION_KEYS)).toBe(0);
    expect(cosine(emptyVector(), a, CAUSE_DIMENSION_KEYS)).toBe(0);
    expect(cosine(emptyVector(), emptyVector(), CAUSE_DIMENSION_KEYS)).toBe(0);
  });

  it('is symmetric and stays within 0..1', () => {
    const a = vector({ 'cause.youth': 0.9, 'cause.arts_culture': 0.2, 'cause.health': 0.7 });
    const b = vector({ 'cause.youth': 0.1, 'cause.arts_culture': 1, 'cause.health': 0.3 });
    const ab = cosine(a, b, CAUSE_DIMENSION_KEYS);
    expect(ab).toBeCloseTo(cosine(b, a, CAUSE_DIMENSION_KEYS), 12);
    expect(ab).toBeGreaterThan(0);
    expect(ab).toBeLessThan(1);
  });

  it('only looks at the keys it is given', () => {
    const a = vector({ 'cause.youth': 1, 'size.small': 1 });
    const b = vector({ 'cause.youth': 1, 'size.established': 1 });
    expect(cosine(a, b, CAUSE_DIMENSION_KEYS)).toBeCloseTo(1, 10);
    expect(cosine(a, b, DIMENSION_GROUPS.size)).toBe(0);
  });

  it('treats missing keys on a partial vector as 0', () => {
    expect(cosine({ 'cause.youth': 1 }, { 'cause.youth': 2 }, CAUSE_DIMENSION_KEYS)).toBeCloseTo(
      1,
      10,
    );
    expect(cosine({}, { 'cause.youth': 1 }, CAUSE_DIMENSION_KEYS)).toBe(0);
  });
});

describe('scoreOrganization', () => {
  const donor = makeDonor({
    vector: vector({
      'cause.arts_culture': 1,
      'beneficiary.children': 1,
      'giving.money': 1,
      'horizon.build': 1,
      'size.established': 1,
    }),
  });

  it('weights sum to 1 and a perfect match scores 1', () => {
    const total = Object.values(SCORE_WEIGHTS).reduce((a, b) => a + b, 0);
    expect(total).toBeCloseTo(1, 10);
    const org = makeOrg({ vector: { ...donor.vector } });
    expect(scoreOrganization(donor, org)).toBeCloseTo(1, 10);
  });

  it('applies 0.50 cause, 0.15 beneficiary, 0.15 giving, 0.10 horizon, 0.10 size', () => {
    const causeOnly = makeOrg({ vector: vector({ 'cause.arts_culture': 1 }) });
    expect(scoreOrganization(donor, causeOnly)).toBeCloseTo(0.5, 10);
    const beneficiaryOnly = makeOrg({ vector: vector({ 'beneficiary.children': 0.4 }) });
    expect(scoreOrganization(donor, beneficiaryOnly)).toBeCloseTo(0.15, 10);
    const givingOnly = makeOrg({ vector: vector({ 'giving.money': 1 }) });
    expect(scoreOrganization(donor, givingOnly)).toBeCloseTo(0.15, 10);
    const horizonOnly = makeOrg({ vector: vector({ 'horizon.build': 0.8 }) });
    expect(scoreOrganization(donor, horizonOnly)).toBeCloseTo(0.1, 10);
    const sizeOnly = makeOrg({ vector: vector({ 'size.established': 1 }) });
    expect(scoreOrganization(donor, sizeOnly)).toBeCloseTo(0.1, 10);
    expect(scoreBreakdown(donor, causeOnly)).toEqual({
      cause: 1,
      beneficiary: 0,
      giving: 0,
      horizon: 0,
      size: 0,
    });
  });

  it('a donor with an empty vector scores 0 against everything', () => {
    expect(scoreOrganization(makeDonor(), makeOrg({ vector: { ...donor.vector } }))).toBe(0);
  });

  describe('city penalty', () => {
    const inOjai = makeDonor({ vector: donor.vector, city: 'Ojai' });
    const full = { ...donor.vector };

    it('does not apply when the donor has no city', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Oxnard' });
      expect(scoreOrganization(donor, org)).toBeCloseTo(1, 10);
    });

    it('applies when the organization is in another city and serves no listed city', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Oxnard', cities_served: [] });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(0.5, 10);
      expect(
        scoreOrganization(inOjai, org, { ...DEFAULT_MATCH_SETTINGS, city_penalty: 0.25 }),
      ).toBeCloseTo(0.25, 10);
    });

    it('does not apply when the organization is in the donor city', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Ojai', cities_served: [] });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(1, 10);
    });

    it('uses the quiz city of a postal place when cities_served is empty', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Ojai Valley', cities_served: [] });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(1, 10);
      const to = makeDonor({ vector: full, city: 'Thousand Oaks' });
      const np = makeOrg({ vector: full, city_normalized: 'Newbury Park (Thousand Oaks)' });
      expect(scoreOrganization(to, np)).toBeCloseTo(1, 10);
      const unincorporated = makeDonor({ vector: full, city: 'Unincorporated Ventura County' });
      const somis = makeOrg({ vector: full, city_normalized: 'Somis' });
      expect(scoreOrganization(unincorporated, somis)).toBeCloseTo(1, 10);
    });

    it('does not apply when cities_served lists the donor city, wherever the office is', () => {
      const org = makeOrg({
        vector: full,
        city_normalized: 'Oxnard',
        cities_served: ['Ventura', 'Ojai'],
      });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(1, 10);
      expect(servesCity(org, 'Ojai')).toBe(true);
      expect(servesCity(org, 'Camarillo')).toBe(false);
    });

    it('applies when cities_served is filled in and omits the donor city, even if the office is there', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Ojai', cities_served: ['Oxnard'] });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(0.5, 10);
    });

    it('never applies to a countywide organization', () => {
      const org = makeOrg({ vector: full, city_normalized: 'Oxnard', countywide: true });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(1, 10);
    });

    it('applies when the organization has no known city at all', () => {
      const org = makeOrg({ vector: full, city_normalized: null, cities_served: [] });
      expect(scoreOrganization(inOjai, org)).toBeCloseTo(0.5, 10);
    });
  });

  describe('countywide bonus', () => {
    const half = makeOrg({ vector: vector({ 'cause.arts_culture': 1 }), countywide: true });

    it('adds 0.02 for a 0.2 bonus when the organization is countywide', () => {
      const base = scoreOrganization(donor, half);
      expect(base).toBeCloseTo(0.5, 10);
      const across = makeDonor({ vector: donor.vector, countywideBonus: 0.2 });
      expect(scoreOrganization(across, half)).toBeCloseTo(base + 0.02, 10);
      const both = makeDonor({ vector: donor.vector, countywideBonus: 0.4 });
      expect(scoreOrganization(both, half)).toBeCloseTo(base + 0.04, 10);
    });

    it('does nothing for a local organization', () => {
      const local = makeOrg({ vector: vector({ 'cause.arts_culture': 1 }), countywide: false });
      const across = makeDonor({ vector: donor.vector, countywideBonus: 0.2 });
      expect(scoreOrganization(across, local)).toBeCloseTo(0.5, 10);
    });

    it('a countywide organization gets the bonus and no penalty when the donor named a city', () => {
      // The penalty only applies to local organizations, so the bonus lands on the full score.
      const inOjai = makeDonor({ vector: donor.vector, city: 'Ojai', countywideBonus: 0.2 });
      expect(scoreOrganization(inOjai, half)).toBeCloseTo(0.52, 10);
    });
  });

  it('clamps to 0..1', () => {
    const perfect = makeOrg({ vector: { ...donor.vector }, countywide: true });
    const eager = makeDonor({ vector: donor.vector, countywideBonus: 0.4 });
    expect(scoreOrganization(eager, perfect)).toBe(1);
  });
});

describe('isEligible', () => {
  it('needs donor_match_eligible and an active IRS status', () => {
    expect(isEligible(makeOrg())).toBe(true);
    expect(isEligible(makeOrg({ donor_match_eligible: false }))).toBe(false);
    expect(isEligible(makeOrg({ irs_status: 'revoked' }))).toBe(false);
    expect(isEligible(makeOrg({ irs_status: 'unknown' }))).toBe(false);
  });
});
