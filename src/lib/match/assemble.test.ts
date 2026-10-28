import { describe, expect, it } from 'vitest';
import {
  answersSeed,
  assembleResults,
  isFeaturedCandidate,
  rankScored,
  tieBreakKey,
  type ScoredOrg,
} from './assemble';
import { runMatch } from './index';
import { DEFAULT_MATCH_SETTINGS, type Answers, type MatchSettings } from './types';
import { makeOrg, vector } from './test-helpers';

function pool(
  entries: Array<{
    name: string;
    score: number;
    featured?: boolean;
    founding?: boolean;
    verified?: boolean;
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
    const a: Answers = { q1: 'across_county', q3: 'culture', q6: 'money' };
    expect(answersSeed(a)).toBe(answersSeed({ q6: 'money', q3: 'culture', q1: 'across_county' }));
    expect(answersSeed(a)).not.toBe(answersSeed({ ...a, q6: 'time' }));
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
  const answers: Answers[] = [
    { q1: 'across_county', q3: 'culture', q4: 'whole_community', q6: 'money' },
    { q1: 'across_county', q3: 'culture', q4: 'children_teens', q6: 'money' },
    { q1: 'not_sure', q3: 'culture', q4: 'whole_community', q6: 'events' },
    { q1: 'greatest_need', q3: 'culture', q4: 'whole_community', q6: 'both' },
    { q1: 'across_county', q3: 'opportunity', q4: 'adults_families', q7: 'no_preference' },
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
