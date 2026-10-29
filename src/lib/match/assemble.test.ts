import { describe, expect, it } from 'vitest';
import { CITIES, CITY_OPTIONS, type CityOption } from '@/data/cities';
import {
  answersSeed,
  assembleResults,
  featuredReaches,
  isFeaturedCandidate,
  rankScored,
  tieBreakKey,
  type ScoredOrg,
} from './assemble';
import { buildDonorProfile } from './donor';
import { runMatch } from './index';
import { cityOptionId, OUTSIDE_COUNTY_OPTION_ID } from './questions';
import { scoreOrganization } from './score';
import { DEFAULT_MATCH_SETTINGS, type Answers, type MatchSettings } from './types';
import {
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  SERRA_CROSS_CONSERVANCY_EIN,
  STARTUP_VENTURA_EIN,
} from './vectors';
import { makeOrg, vector } from './test-helpers';

/**
 * Scored organizations for the assembly tests. Each is countywide unless the entry says otherwise,
 * so the Featured city rule (featuredReaches) lets every Featured entry through whatever the
 * donor's home city; the city rule has its own tests below.
 */
function pool(
  entries: Array<{
    name: string;
    score: number;
    featured?: boolean;
    founding?: boolean;
    verified?: boolean;
    countywide?: boolean;
    cities?: string[];
    id?: string;
  }>,
): ScoredOrg[] {
  return entries.map((e) => ({
    org: makeOrg({
      id: e.id ?? e.name,
      name: e.name,
      featured_active: e.featured ?? false,
      founding_partner: e.founding ?? false,
      verified: e.verified ?? false,
      countywide: e.countywide ?? true,
      cities_served: e.cities ?? [],
    }),
    score: e.score,
  }));
}

const SETTINGS: MatchSettings = { ...DEFAULT_MATCH_SETTINGS };

const ALPHABET = ['Alpha', 'Beta', 'Delta', 'Echo', 'Foxtrot', 'Golf', 'Hotel', 'India'];

describe('rankScored', () => {
  it('sorts by score descending and keeps one entry per org, at its highest score', () => {
    const ranked = rankScored(
      pool([
        { name: 'Beta', score: 0.5 },
        { name: 'Alpha', score: 0.6 },
        { name: 'Gamma', score: 0.9 },
        { name: 'Gamma', score: 0.7 },
      ]),
    );
    expect(ranked.map((r) => r.org.name)).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(ranked[0].score).toBe(0.9);
  });

  it('puts a verified organization first among equal scores, never above a higher score', () => {
    for (let seed = 0; seed < 20; seed++) {
      const ranked = rankScored(
        pool([
          { name: 'Alpha', score: 0.5 },
          { name: 'Zulu', score: 0.5, verified: true },
          { name: 'Beta', score: 0.5 },
          { name: 'Top', score: 0.8 },
        ]),
        seed,
      );
      expect(ranked.map((r) => r.org.name).slice(0, 2)).toEqual(['Top', 'Zulu']);
    }
  });

  it('does not order equal scores by name: the seed decides, and the same seed repeats', () => {
    const tied = pool(ALPHABET.map((name) => ({ name, score: 0.5 })));
    const orders = new Set<string>();
    for (let seed = 0; seed < 20; seed++) {
      const order = rankScored(tied, seed).map((r) => r.org.name);
      expect(rankScored([...tied].reverse(), seed).map((r) => r.org.name)).toEqual(order);
      orders.add(order.join(','));
    }
    expect(orders.has(ALPHABET.join(','))).toBe(false);
    expect(orders.size).toBeGreaterThan(1);

    // Two organizations: across seeds each comes first some of the time.
    const pair = pool([
      { name: 'Alpha', score: 0.5 },
      { name: 'Beta', score: 0.5 },
    ]);
    const firsts = new Set(
      Array.from({ length: 20 }, (_, seed) => rankScored(pair, seed)[0].org.name),
    );
    expect(firsts).toEqual(new Set(['Alpha', 'Beta']));
  });

  it('answersSeed is the same for the same answers in any key order, and differs otherwise', () => {
    const a: Answers = { q2: 'ojai', q1: 'across_county', q3: 'culture', q6: 'money' };
    expect(answersSeed(a)).toBe(
      answersSeed({ q6: 'money', q3: 'culture', q1: 'across_county', q2: 'ojai' }),
    );
    expect(answersSeed(a)).not.toBe(answersSeed({ ...a, q6: 'time' }));
    expect(answersSeed(a)).not.toBe(answersSeed({ ...a, q2: 'outside_county' }));
    expect(answersSeed({})).toBe(answersSeed({}));
    expect(tieBreakKey('org-1', 7)).toBe(tieBreakKey('org-1', 7));
    expect(tieBreakKey('org-1', 7)).not.toBe(tieBreakKey('org-1', 8));
  });
});

describe('runMatch tie-break', () => {
  // Every organization has the same vector and settings, so every score is equal and only the
  // tie-break orders them.
  const candidates = ALPHABET.map((name) =>
    makeOrg({
      id: `tied-${name.toLowerCase()}`,
      name,
      countywide: true,
      vector: vector({ 'cause.arts_culture': 1, 'giving.money': 1, 'horizon.build': 1 }),
    }),
  );
  // Every donor answers the city question first (bank version 2). The organizations are
  // countywide, so neither a city nor Outside the county changes a score.
  const answers: Answers[] = [
    {
      q2: 'outside_county',
      q1: 'across_county',
      q3: 'culture',
      q4: 'whole_community',
      q6: 'money',
    },
    { q2: 'oxnard', q1: 'across_county', q3: 'culture', q4: 'children_teens', q6: 'money' },
    { q2: 'ojai', q1: 'my_city', q3: 'culture', q4: 'whole_community', q6: 'events' },
    { q2: 'outside_county', q1: 'greatest_need', q3: 'culture', q4: 'whole_community', q6: 'both' },
    {
      q2: 'ventura',
      q1: 'across_county',
      q3: 'opportunity',
      q4: 'adults_families',
      q7: 'no_preference',
    },
  ];

  it('gives two organizations with equal scores an order that is not by name', () => {
    const orders = answers.map((set) => {
      const run = runMatch(set, candidates);
      const all = [...run.results, ...run.more];
      expect(new Set(all.map((r) => r.score)).size).toBe(1);
      return all.map((r) => r.org.name);
    });
    for (const order of orders) expect(order).not.toEqual([...order].sort());
    expect(new Set(orders.map((order) => order.join(','))).size).toBeGreaterThan(1);
  });

  it('gives the same answers the same order twice', () => {
    for (const set of answers) {
      const first = runMatch(set, candidates);
      const second = runMatch({ ...set }, [...candidates].reverse());
      expect(second.resultOrgIds).toEqual(first.resultOrgIds);
      expect(second.more.map((r) => r.org.id)).toEqual(first.more.map((r) => r.org.id));
    }
  });
});

describe('assembleResults', () => {
  it('puts featured first, fills with organic, and records both id lists', () => {
    const out = assembleResults(
      pool([
        { name: 'Organic A', score: 0.95 },
        { name: 'Featured X', score: 0.6, featured: true },
        { name: 'Organic B', score: 0.5 },
        { name: 'Featured Y', score: 0.4, featured: true },
        { name: 'Organic C', score: 0.3 },
      ]),
      SETTINGS,
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['Featured X', 'Featured Y', 'Organic A']);
    expect(out.results.map((r) => r.featured)).toEqual([true, true, false]);
    expect(out.featuredOrgIds).toEqual(['Featured X', 'Featured Y']);
    expect(out.resultOrgIds).toEqual(['Featured X', 'Featured Y', 'Organic A']);
    expect(out.more.map((r) => r.org.name)).toEqual(['Organic B', 'Organic C']);
  });

  it('never shows the same organization twice', () => {
    const twice = pool([
      { name: 'Dup', score: 0.9, featured: true, id: 'same' },
      { name: 'Dup', score: 0.8, featured: true, id: 'same' },
      { name: 'Organic A', score: 0.7 },
      { name: 'Organic B', score: 0.6 },
    ]);
    const out = assembleResults(twice, SETTINGS);
    const ids = [...out.resultOrgIds, ...out.more.map((r) => r.org.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(out.resultOrgIds).toEqual(['same', 'Organic A', 'Organic B']);
  });

  it('always leaves at least one organic slot', () => {
    const out = assembleResults(
      pool([
        { name: 'F1', score: 0.9, featured: true },
        { name: 'F2', score: 0.9, featured: true },
        { name: 'F3', score: 0.9, featured: true },
        { name: 'O1', score: 0.1 },
      ]),
      { ...SETTINGS, featured_max_slots: 3 },
    );
    expect(out.results.filter((r) => r.featured)).toHaveLength(2);
    expect(out.results.filter((r) => !r.featured).map((r) => r.org.name)).toEqual(['O1']);
  });

  it('caps featured at featured_max_slots, highest first', () => {
    const out = assembleResults(
      pool([
        { name: 'F low', score: 0.5, featured: true },
        { name: 'F high', score: 0.9, featured: true },
        { name: 'F mid', score: 0.7, featured: true },
        { name: 'O1', score: 0.95 },
        { name: 'O2', score: 0.2 },
      ]),
      { ...SETTINGS, featured_max_slots: 1, results_count: 3 },
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['F high', 'O1', 'O2']);
    expect(out.featuredOrgIds).toEqual(['F high']);
  });

  it('excludes featured organizations below featured_min_score', () => {
    const out = assembleResults(
      pool([
        { name: 'F under', score: 0.29, featured: true },
        { name: 'F over', score: 0.3, featured: true },
        { name: 'O1', score: 0.8 },
        { name: 'O2', score: 0.7 },
      ]),
      SETTINGS,
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['F over', 'O1', 'O2']);
    expect(out.resultOrgIds).not.toContain('F under');
    expect(out.more.map((r) => r.org.id)).not.toContain('F under');
  });

  it('treats a founding partner as Featured even when featured_active is false', () => {
    const out = assembleResults(
      pool([
        { name: 'Founding', score: 0.6, founding: true },
        { name: 'O1', score: 0.9 },
        { name: 'O2', score: 0.8 },
      ]),
      SETTINGS,
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['Founding', 'O1', 'O2']);
    expect(out.results[0].featured).toBe(true);
    expect(out.featuredOrgIds).toEqual(['Founding']);
    expect(isFeaturedCandidate(out.results[0].org)).toBe(true);
    expect(isFeaturedCandidate(out.results[1].org)).toBe(false);
  });

  it('falls back to organic when no featured organization clears the threshold', () => {
    const out = assembleResults(
      pool([
        { name: 'F1', score: 0.2, featured: true },
        { name: 'F2', score: 0.1, featured: true },
        { name: 'O1', score: 0.8 },
        { name: 'O2', score: 0.7 },
        { name: 'O3', score: 0.6 },
        { name: 'O4', score: 0.5 },
      ]),
      SETTINGS,
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['O1', 'O2', 'O3']);
    expect(out.results.every((r) => !r.featured)).toBe(true);
    expect(out.featuredOrgIds).toEqual([]);
    expect(out.more.map((r) => r.org.name)).toEqual(['O4']);
  });

  it('more is the next five organic results after the ones shown', () => {
    const entries = Array.from({ length: 12 }, (_, i) => ({
      name: `O${String(i).padStart(2, '0')}`,
      score: 1 - i * 0.05,
    }));
    const out = assembleResults(pool(entries), SETTINGS);
    expect(out.results.map((r) => r.org.name)).toEqual(['O00', 'O01', 'O02']);
    expect(out.more.map((r) => r.org.name)).toEqual(['O03', 'O04', 'O05', 'O06', 'O07']);
  });

  it('returns fewer results than results_count when the pool is small', () => {
    const out = assembleResults(pool([{ name: 'Only', score: 0.4 }]), SETTINGS);
    expect(out.results.map((r) => r.org.name)).toEqual(['Only']);
    expect(out.more).toEqual([]);
  });

  it('with results_count 1 there is no featured slot', () => {
    const out = assembleResults(
      pool([
        { name: 'F', score: 0.9, featured: true },
        { name: 'O', score: 0.5 },
      ]),
      { ...SETTINGS, results_count: 1 },
    );
    expect(out.results.map((r) => r.org.name)).toEqual(['O']);
  });

  it('is empty for an empty pool', () => {
    expect(assembleResults([], SETTINGS)).toEqual({
      results: [],
      more: [],
      featuredOrgIds: [],
      resultOrgIds: [],
    });
  });
});

describe('featuredReaches: the Featured city rule', () => {
  const EVERY_HOME_CITY: Array<CityOption | null> = [...CITY_OPTIONS, null];

  it('lets a countywide organization reach every donor, with a home city or without one', () => {
    const org = makeOrg({ countywide: true, city_normalized: 'Oxnard', cities_served: ['Oxnard'] });
    for (const homeCity of EVERY_HOME_CITY) expect(featuredReaches(org, homeCity)).toBe(true);
  });

  it('lets an organization that is not countywide reach only donors in a city it serves', () => {
    const org = makeOrg({
      countywide: false,
      city_normalized: 'Ventura',
      cities_served: ['Ventura'],
    });
    for (const homeCity of CITY_OPTIONS) {
      expect(featuredReaches(org, homeCity), homeCity).toBe(homeCity === 'Ventura');
    }
    expect(featuredReaches(org, null)).toBe(false);
  });

  it('reads cities_served as servesCity does, and city_normalized when cities_served is empty', () => {
    const listed = makeOrg({
      countywide: false,
      city_normalized: 'Ventura',
      cities_served: ['Newbury Park (Thousand Oaks)', 'Piru'],
    });
    expect(featuredReaches(listed, 'Thousand Oaks')).toBe(true);
    expect(featuredReaches(listed, 'Unincorporated Ventura County')).toBe(true);
    // A listed cities_served wins over the city the organization is registered in.
    expect(featuredReaches(listed, 'Ventura')).toBe(false);

    const unlisted = makeOrg({
      countywide: false,
      city_normalized: 'Ojai Valley',
      cities_served: [],
    });
    expect(featuredReaches(unlisted, 'Ojai')).toBe(true);
    expect(featuredReaches(unlisted, 'Ventura')).toBe(false);

    const nowhere = makeOrg({ countywide: false, city_normalized: null, cities_served: [] });
    for (const homeCity of EVERY_HOME_CITY) expect(featuredReaches(nowhere, homeCity)).toBe(false);
  });
});

describe('assembleResults with a home city', () => {
  const scored = pool([
    { name: 'Local featured', score: 0.9, featured: true, countywide: false, cities: ['Ventura'] },
    { name: 'Countywide featured', score: 0.5, featured: true },
    { name: 'O1', score: 0.8 },
    { name: 'O2', score: 0.7 },
    { name: 'O3', score: 0.6 },
  ]);

  it('gives a Featured slot to an organization that serves the home city', () => {
    const out = assembleResults(scored, SETTINGS, 0, 'Ventura');
    expect(out.featuredOrgIds).toEqual(['Local featured', 'Countywide featured']);
    expect(out.resultOrgIds).toEqual(['Local featured', 'Countywide featured', 'O1']);
    expect(out.results.map((r) => r.featured)).toEqual([true, true, false]);
  });

  it('leaves out, rather than shows unlabeled, a Featured organization that does not serve it', () => {
    for (const homeCity of ['Oxnard', 'Thousand Oaks', null] as const) {
      const out = assembleResults(scored, SETTINGS, 0, homeCity);
      const label = String(homeCity);
      expect(out.featuredOrgIds, label).toEqual(['Countywide featured']);
      expect(out.resultOrgIds, label).toEqual(['Countywide featured', 'O1', 'O2']);
      expect(
        out.more.map((r) => r.org.id),
        label,
      ).toEqual(['O3']);
    }
  });

  it('treats a missing home city as none: only countywide Featured organizations take a slot', () => {
    const ids = (out: ReturnType<typeof assembleResults>) => ({
      featured: out.featuredOrgIds,
      results: out.resultOrgIds,
      more: out.more.map((r) => r.org.id),
    });
    expect(ids(assembleResults(scored, SETTINGS))).toEqual(
      ids(assembleResults(scored, SETTINGS, 0, null)),
    );
  });

  it('still holds a local Featured organization to featured_min_score', () => {
    const under = pool([
      { name: 'Local under', score: 0.29, featured: true, countywide: false, cities: ['Ventura'] },
      { name: 'O1', score: 0.8 },
    ]);
    const out = assembleResults(under, SETTINGS, 0, 'Ventura');
    expect(out.featuredOrgIds).toEqual([]);
    expect(out.resultOrgIds).toEqual(['O1']);
  });
});

describe('Serra Cross Conservancy is Featured only for donors in Ventura', () => {
  const THRESHOLD = DEFAULT_MATCH_SETTINGS.featured_min_score;
  const Q1_OPTIONS = ['my_city', 'across_county', 'greatest_need', 'not_sure'];

  // As supabase/seed.sql writes the three founding partners.
  const serraCross = makeOrg({
    id: 'serra-cross-conservancy',
    name: 'Serra Cross Conservancy',
    city_normalized: 'Ventura',
    cities_served: ['Ventura'],
    countywide: false,
    featured_active: true,
    founding_partner: true,
    verified: true,
    vector: FOUNDING_PARTNER_VECTORS[SERRA_CROSS_CONSERVANCY_EIN],
  });
  const newWest = makeOrg({
    id: 'new-west-symphony',
    name: 'New West Symphony',
    city_normalized: 'Thousand Oaks',
    cities_served: [...CITIES],
    countywide: true,
    featured_active: true,
    founding_partner: true,
    verified: true,
    vector: FOUNDING_PARTNER_VECTORS[NEW_WEST_SYMPHONY_EIN],
  });
  const startupVentura = makeOrg({
    id: 'startup-ventura',
    name: 'Startup Ventura',
    city_normalized: 'Ventura',
    cities_served: [...CITIES],
    countywide: true,
    featured_active: true,
    founding_partner: true,
    verified: true,
    vector: FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA_EIN],
  });
  const candidates = [
    serraCross,
    newWest,
    startupVentura,
    makeOrg({
      id: 'ventura-history-museum',
      city_normalized: 'Ventura',
      vector: vector({
        'cause.arts_culture': 1,
        'beneficiary.community': 0.6,
        'giving.money': 1,
        'horizon.build': 0.8,
        'size.small': 1,
      }),
    }),
    makeOrg({
      id: 'oxnard-food-share',
      city_normalized: 'Oxnard',
      vector: vector({
        'cause.basic_needs': 1,
        'beneficiary.adults_families': 0.7,
        'giving.money': 1,
        'horizon.relief': 0.9,
        'size.small': 1,
      }),
    }),
    ...Array.from({ length: 6 }, (_, i) =>
      makeOrg({
        id: `arts-group-${i + 1}`,
        city_normalized: i % 2 === 0 ? 'Oxnard' : 'Camarillo',
        vector: vector({
          'cause.arts_culture': 0.9 - i * 0.05,
          'beneficiary.community': 0.6,
          'giving.money': 1,
          'horizon.build': 0.8,
          'size.small': 0.5,
          'size.established': 0.5,
        }),
      }),
    ),
  ];

  /** q3 to q12 for a donor drawn to arts and culture, which Serra Cross's IRS seed is. */
  const ARTS: Answers = {
    q3: 'culture',
    q4: 'whole_community',
    q5: 'kid_learns_instrument',
    q6: 'events',
    q7: 'small',
    q8: 'people_stories',
    q9: 'volunteer_events',
    q10: 'youth_orchestra',
    q11: 'not_enough_for_kids',
    q12: 'over_years',
  };

  /** q3 to q12 for a donor drawn to food, housing and crisis help. */
  const BASIC_NEEDS: Answers = {
    q3: 'immediate_help',
    q4: 'adults_families',
    q5: 'family_groceries',
    q6: 'money',
    q7: 'established',
    q8: 'people_stories',
    q9: 'give_and_go',
    q10: 'shelter_beds',
    q11: 'cost_of_living',
    q12: 'this_month',
  };

  const everyId = (run: ReturnType<typeof runMatch>) => [
    ...run.resultOrgIds,
    ...run.more.map((r) => r.org.id),
  ];

  it('a Ventura donor giving across the county gets it Featured when it clears the threshold', () => {
    const run = runMatch({ q2: 'ventura', q1: 'across_county', ...ARTS }, candidates);
    expect(run.donor.homeCity).toBe('Ventura');
    expect(run.donor.city).toBeNull();
    expect(scoreOrganization(run.donor, serraCross)).toBeGreaterThanOrEqual(THRESHOLD);
    expect(run.featuredOrgIds).toContain(serraCross.id);
    expect(run.results.find((r) => r.org.id === serraCross.id)?.featured).toBe(true);
    expect(run.results.some((r) => !r.featured)).toBe(true);
  });

  it('a Ventura donor who chose Near where I live still gets it Featured', () => {
    const run = runMatch({ q2: 'ventura', q1: 'my_city', ...ARTS }, candidates);
    expect(run.donor.city).toBe('Ventura');
    expect(run.donor.homeCity).toBe('Ventura');
    expect(scoreOrganization(run.donor, serraCross)).toBeGreaterThanOrEqual(THRESHOLD);
    expect(run.featuredOrgIds).toContain(serraCross.id);
  });

  it('a Ventura donor whose answers leave it under the threshold does not see it', () => {
    const run = runMatch({ q2: 'ventura', q1: 'across_county', ...BASIC_NEEDS }, candidates);
    expect(scoreOrganization(run.donor, serraCross)).toBeLessThan(THRESHOLD);
    expect(everyId(run)).not.toContain(serraCross.id);
  });

  it('an Oxnard donor never sees it, though its score clears the threshold', () => {
    for (const q1 of Q1_OPTIONS) {
      const run = runMatch({ q2: 'oxnard', q1, ...ARTS }, candidates);
      expect(run.donor.homeCity, q1).toBe('Oxnard');
      expect(everyId(run), q1).not.toContain(serraCross.id);
      expect(run.featuredOrgIds.length, q1).toBeGreaterThan(0);
    }
    // Across the county carries no city penalty, so the score is the Ventura donor's: only the
    // city rule leaves it out.
    const across = runMatch({ q2: 'oxnard', q1: 'across_county', ...ARTS }, candidates);
    expect(scoreOrganization(across.donor, serraCross)).toBeGreaterThanOrEqual(THRESHOLD);
    expect(across.featuredOrgIds).toEqual([newWest.id, startupVentura.id]);
  });

  it('a donor outside the county never sees it', () => {
    for (const q1 of Q1_OPTIONS) {
      const run = runMatch({ q2: OUTSIDE_COUNTY_OPTION_ID, q1, ...ARTS }, candidates);
      expect(run.donor.homeCity, q1).toBeNull();
      expect(everyId(run), q1).not.toContain(serraCross.id);
      expect(run.featuredOrgIds, q1).toEqual([newWest.id, startupVentura.id]);
    }
  });

  it('a saved version 1 answer set without q2 never sees it', () => {
    const saved: Answers = { q1: 'across_county', ...ARTS };
    expect(buildDonorProfile(saved).homeCity).toBeNull();
    const run = runMatch(saved, candidates);
    expect(everyId(run)).not.toContain(serraCross.id);
    expect(run.featuredOrgIds).toEqual([newWest.id, startupVentura.id]);
  });

  it('a donor in any other county option never sees it', () => {
    for (const city of CITY_OPTIONS) {
      if (city === 'Ventura') continue;
      for (const q1 of Q1_OPTIONS) {
        const run = runMatch({ q2: cityOptionId(city), q1, ...ARTS }, candidates);
        expect(run.donor.homeCity, `${city} ${q1}`).toBe(city);
        expect(everyId(run), `${city} ${q1}`).not.toContain(serraCross.id);
      }
    }
  });
});
