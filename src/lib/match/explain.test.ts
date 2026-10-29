import { describe, expect, it } from 'vitest';
import { buildDonorProfile } from './donor';
import { DIMENSION_LABELS, dimensionLabel, explainMatch, matchReasons } from './explain';
import { DIMENSION_KEYS } from './types';
import { makeDonor, makeOrg, vector } from './test-helpers';

describe('labels', () => {
  it('has a plain words label for every dimension', () => {
    for (const key of DIMENSION_KEYS) {
      expect(DIMENSION_LABELS[key]).toBeTruthy();
      expect(DIMENSION_LABELS[key]).toBe(dimensionLabel(key));
      expect(DIMENSION_LABELS[key]).not.toMatch(/\./);
    }
    expect(dimensionLabel('cause.basic_needs')).toBe('Food, housing and crisis');
    expect(dimensionLabel('beneficiary.children')).toBe('Children and teens');
    expect(dimensionLabel('beneficiary.adults_families')).toBe('Adults and families');
    expect(dimensionLabel('beneficiary.seniors')).toBe('Seniors');
    expect(dimensionLabel('beneficiary.community')).toBe('The whole community');
    expect(dimensionLabel('giving.money')).toBe('Giving money');
    expect(dimensionLabel('giving.time')).toBe('Giving time');
    expect(dimensionLabel('giving.events')).toBe('Showing up to events');
    expect(dimensionLabel('horizon.relief')).toBe('Immediate help');
    expect(dimensionLabel('horizon.build')).toBe('Long-term change');
    expect(dimensionLabel('size.small')).toBe('Small organization');
    expect(dimensionLabel('size.established')).toBe('Established organization');
  });
});

describe('explainMatch', () => {
  it('picks the two largest shared dimensions, strongest first', () => {
    const donor = makeDonor({
      vector: vector({
        'cause.arts_culture': 1,
        'cause.youth': 0.6,
        'beneficiary.children': 0.9,
        'giving.time': 1,
        'horizon.build': 0.5,
      }),
    });
    const org = makeOrg({
      vector: vector({
        'cause.arts_culture': 0.5,
        'cause.youth': 1,
        'beneficiary.children': 0.9,
        'giving.money': 1,
        'horizon.build': 1,
      }),
    });
    // Products: children 0.81, youth 0.6, arts 0.5, build 0.5, time 0.
    expect(matchReasons(donor, org).map((r) => r.key)).toEqual([
      'beneficiary.children',
      'cause.youth',
    ]);
    expect(explainMatch(donor, org)).toBe('Children and teens · Youth');
  });

  it('counts Countywide when the donor chose across the county and the org is countywide', () => {
    const donor = makeDonor({
      vector: vector({ 'cause.arts_culture': 1, 'giving.money': 1 }),
      countywideBonus: 0.2,
    });
    const org = makeOrg({
      vector: vector({ 'cause.arts_culture': 1, 'giving.money': 1 }),
      countywide: true,
    });
    expect(explainMatch(donor, org)).toBe('Arts and culture · Countywide');
    expect(explainMatch(donor, makeOrg({ vector: org.vector, countywide: false }))).toBe(
      'Arts and culture · Giving money',
    );
  });

  it('counts Countywide when the donor chose a city and the countywide org serves it', () => {
    const donor = makeDonor({ vector: vector({ 'cause.health': 1 }), city: 'Ojai' });
    const org = makeOrg({ vector: vector({ 'cause.health': 0.8 }), countywide: true });
    expect(explainMatch(donor, org)).toBe('Health · Countywide');
    const local = makeOrg({ vector: vector({ 'cause.health': 0.8 }), city_normalized: 'Ojai' });
    expect(explainMatch(donor, local)).toBe('Health');
  });

  it('explains from the answers: the city counts only after Near where I live', () => {
    const health = { q3: 'immediate_help' };
    const countywide = makeOrg({ vector: vector({ 'cause.basic_needs': 0.8 }), countywide: true });
    const nearHome = buildDonorProfile({ q2: 'ojai', q1: 'my_city', ...health });
    expect(explainMatch(nearHome, countywide)).toBe('Food, housing and crisis · Countywide');
    // A city with another q1 answer, or Outside the county with my_city, names no city.
    for (const answers of [
      { q2: 'ojai', q1: 'not_sure', ...health },
      { q2: 'outside_county', q1: 'my_city', ...health },
    ]) {
      expect(explainMatch(buildDonorProfile(answers), countywide)).toBe('Food, housing and crisis');
    }
  });

  it('explains a saved version 1 answer set as it did before', () => {
    const countywide = makeOrg({ vector: vector({ 'cause.health': 0.8 }), countywide: true });
    // Version 1 asked q2 only after My city; without it the donor named no city.
    const withCity = buildDonorProfile({ q1: 'my_city', q2: 'ojai', q10: 'free_clinic' });
    const withoutCity = buildDonorProfile({ q1: 'not_sure', q10: 'free_clinic' });
    expect(explainMatch(withCity, countywide)).toBe('Health · Countywide');
    expect(explainMatch(withoutCity, countywide)).toBe('Health');
  });

  it('ignores Countywide when the donor neither chose the county nor a city', () => {
    const donor = makeDonor({ vector: vector({ 'cause.health': 1 }) });
    const org = makeOrg({ vector: vector({ 'cause.health': 0.8 }), countywide: true });
    expect(explainMatch(donor, org)).toBe('Health');
  });

  it('breaks ties in dimension order with Countywide after the causes', () => {
    const donor = makeDonor({
      vector: vector({ 'cause.youth': 1, 'cause.education': 1, 'giving.money': 1 }),
      countywideBonus: 0.2,
    });
    const org = makeOrg({
      vector: vector({ 'cause.youth': 1, 'cause.education': 1, 'giving.money': 1 }),
      countywide: true,
    });
    expect(explainMatch(donor, org)).toBe('Education · Youth');
    expect(matchReasons(donor, org, 4).map((r) => r.label)).toEqual([
      'Education',
      'Youth',
      'Countywide',
      'Giving money',
    ]);
  });

  it('is empty when nothing overlaps and one label when only one does', () => {
    expect(explainMatch(makeDonor(), makeOrg())).toBe('');
    const donor = makeDonor({ vector: vector({ 'size.small': 1 }) });
    expect(explainMatch(donor, makeOrg({ vector: vector({ 'size.small': 1 }) }))).toBe(
      'Small organization',
    );
  });
});
