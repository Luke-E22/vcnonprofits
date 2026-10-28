import { describe, expect, it } from 'vitest';
import { assembleResults, isFeaturedCandidate, rankScored, type ScoredOrg } from './assemble';
import { DEFAULT_MATCH_SETTINGS, type MatchSettings } from './types';
import { makeOrg } from './test-helpers';

function pool(
  entries: Array<{
    name: string;
    score: number;
    featured?: boolean;
    founding?: boolean;
    id?: string;
  }>,
): ScoredOrg[] {
  return entries.map((e) => ({
    org: makeOrg({
      id: e.id ?? e.name,
      name: e.name,
      featured_active: e.featured ?? false,
      founding_partner: e.founding ?? false,
    }),
    score: e.score,
  }));
}

const SETTINGS: MatchSettings = { ...DEFAULT_MATCH_SETTINGS };

describe('rankScored', () => {
  it('sorts by score descending, then name, and keeps one entry per org', () => {
    const ranked = rankScored(
      pool([
        { name: 'Beta', score: 0.5 },
        { name: 'Alpha', score: 0.5 },
        { name: 'Gamma', score: 0.9 },
        { name: 'Gamma', score: 0.7 },
      ]),
    );
    expect(ranked.map((r) => r.org.name)).toEqual(['Gamma', 'Alpha', 'Beta']);
    expect(ranked[0].score).toBe(0.9);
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
