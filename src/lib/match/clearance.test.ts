// The founding partner clearance report SPEC 6.6 asks for: how often New West Symphony and
// Startup Ventura score at or above featured_min_score across 200 random answer sets, so Luke can
// tune the threshold. The sample is seeded and reproducible.
//
// The report has to reach plain `pnpm test` output. Vitest's default reporter hides console output
// and annotations from passing tests, so each line is written straight to stdout and also attached
// as a test annotation, which the verbose, junit, html and GitHub reporters display.

import { EOL } from 'node:os';
import { describe, expect, it } from 'vitest';
import { CITIES } from '@/data/cities';
import { NTEE_MAJOR_GROUPS } from '@/data/irs-codes';
import { NTEE_SEED_GROUPS } from '@/data/ntee-map';
import { isFeaturedCandidate } from './assemble';
import { runMatch } from './index';
import { isQuestionVisible, QUESTION_BANK } from './questions';
import { scoreOrganization } from './score';
import { DEFAULT_MATCH_SETTINGS, type Answers, type OrgCandidate } from './types';
import {
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  seedVectorFromNtee,
  STARTUP_VENTURA_EIN,
} from './vectors';
import { makeOrg, mulberry32 } from './test-helpers';

const SEED = 20261027;
const RUNS = 200;
const SETTINGS = DEFAULT_MATCH_SETTINGS;
/** One source for the threshold: the same settings object runMatch scores with. */
const THRESHOLD = SETTINGS.featured_min_score;
const MIN_CLEARANCE = 0.6;
const REVENUE_LEVELS: Array<number | null> = [null, 200_000, 3_000_000];

function report(line: string): void {
  process.stdout.write(`${line}${EOL}`);
}

interface PoolGroup {
  key: string;
  name: string;
  nteeCode: string | null;
  eligible: boolean;
}

/** Every NTEE letter plus one group with no NTEE code, which a quarter of the IRS rows lack. */
const POOL_GROUPS: readonly PoolGroup[] = [
  ...NTEE_SEED_GROUPS.map((group) => ({
    key: group.letter,
    name: NTEE_MAJOR_GROUPS[group.letter],
    nteeCode: `${group.letter}20`,
    eligible: group.donorMatchEligible,
  })),
  { key: 'blank', name: 'No NTEE code', nteeCode: null, eligible: true },
];

function organicPool(): OrgCandidate[] {
  const pool: OrgCandidate[] = [];
  let i = 0;
  for (const group of POOL_GROUPS) {
    for (const revenue of REVENUE_LEVELS) {
      const city = CITIES[i % CITIES.length];
      pool.push(
        makeOrg({
          id: `organic-${group.key}-${revenue ?? 'unknown'}`,
          slug: `organic-${group.key.toLowerCase()}-${i}`,
          name: `${group.name} ${revenue ?? 'unknown'}`,
          city_normalized: city,
          cities_served: i % 3 === 0 ? [] : [city],
          countywide: i % 13 === 0,
          donor_match_eligible: group.eligible,
          vector: seedVectorFromNtee(group.nteeCode, revenue),
        }),
      );
      i += 1;
    }
  }
  return pool;
}

const newWest = makeOrg({
  id: 'founding-new-west-symphony',
  slug: 'new-west-symphony',
  name: 'New West Symphony',
  city_normalized: null,
  countywide: true,
  featured_active: true,
  founding_partner: true,
  vector: FOUNDING_PARTNER_VECTORS[NEW_WEST_SYMPHONY_EIN],
});

const startupVentura = makeOrg({
  id: 'founding-startup-ventura',
  slug: 'startup-ventura',
  name: 'Startup Ventura',
  city_normalized: null,
  countywide: true,
  featured_active: true,
  founding_partner: true,
  vector: FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA_EIN],
});

/** Answer every visible question, in bank order, so showIf questions see their trigger. */
function randomAnswers(rng: () => number): Answers {
  const answers: Answers = {};
  for (const question of QUESTION_BANK) {
    if (!isQuestionVisible(question, answers)) continue;
    const index = Math.floor(rng() * question.options.length);
    answers[question.id] = question.options[index].id;
  }
  return answers;
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(p * (sorted.length - 1))));
  return sorted[index];
}

interface Summary {
  cleared: number;
  mean: number;
  p10: number;
  line: string;
}

function summarize(name: string, scores: number[]): Summary {
  const sorted = [...scores].sort((a, b) => a - b);
  const cleared = scores.filter((s) => s >= THRESHOLD).length / scores.length;
  const mean = scores.reduce((a, b) => a + b, 0) / scores.length;
  const p10 = percentile(sorted, 0.1);
  const line = `Founding partner clearance, ${name}: ${(cleared * 100).toFixed(1)}% of ${scores.length} runs at or above ${THRESHOLD}, mean ${mean.toFixed(3)}, 10th percentile ${p10.toFixed(3)}, min ${sorted[0].toFixed(3)}, max ${sorted[sorted.length - 1].toFixed(3)}`;
  return { cleared, mean, p10, line };
}

describe('founding partner clearance report', () => {
  const candidates = [...organicPool(), newWest, startupVentura];
  const rng = mulberry32(SEED);
  const answerSets = Array.from({ length: RUNS }, () => randomAnswers(rng));

  it('the random sample is reproducible from the seed and answers every visible question', () => {
    const again = mulberry32(SEED);
    const replay = Array.from({ length: RUNS }, () => randomAnswers(again));
    expect(replay).toEqual(answerSets);
    for (const answers of answerSets) {
      const expected = answers.q1 === 'my_city' ? 12 : 11;
      expect(Object.keys(answers)).toHaveLength(expected);
    }
    expect(answerSets.some((a) => a.q1 === 'my_city')).toBe(true);
    expect(answerSets.some((a) => a.q1 === 'across_county')).toBe(true);
  });

  it(`each founding partner clears ${THRESHOLD} on at least ${MIN_CLEARANCE * 100}% of ${RUNS} runs, and every run has an organic result`, async ({
    annotate,
  }) => {
    const newWestScores: number[] = [];
    const startupScores: number[] = [];
    let featuredShown = 0;

    for (const answers of answerSets) {
      const run = runMatch(answers, candidates, SETTINGS);
      newWestScores.push(scoreOrganization(run.donor, newWest, SETTINGS));
      startupScores.push(scoreOrganization(run.donor, startupVentura, SETTINGS));

      expect(run.results.length).toBeGreaterThan(0);
      expect(run.results.length).toBeLessThanOrEqual(SETTINGS.results_count);
      expect(run.results.some((r) => !r.featured)).toBe(true);
      expect(run.featuredOrgIds.length).toBeLessThanOrEqual(SETTINGS.featured_max_slots);
      expect(new Set(run.resultOrgIds).size).toBe(run.resultOrgIds.length);
      expect(run.resultOrgIds.every((id) => !id.startsWith('organic-T-'))).toBe(true);
      for (const r of run.results) expect(r.featured).toBe(isFeaturedCandidate(r.org));
      featuredShown += run.featuredOrgIds.length;
    }

    const nws = summarize('New West Symphony', newWestScores);
    const sv = summarize('Startup Ventura', startupScores);
    const lines = [
      nws.line,
      sv.line,
      `Featured slots filled across ${RUNS} runs: ${featuredShown} of ${RUNS * SETTINGS.featured_max_slots} possible`,
    ];
    for (const line of lines) {
      report(line);
      await annotate(line);
    }

    expect(nws.cleared).toBeGreaterThanOrEqual(MIN_CLEARANCE);
    expect(sv.cleared).toBeGreaterThanOrEqual(MIN_CLEARANCE);
  });

  it('runMatch filters ineligible candidates and explains every result', () => {
    const run = runMatch(answerSets[0], candidates);
    expect(run.questionBankVersion).toBe(1);
    expect(run.scoredCount).toBe(candidates.filter((c) => c.donor_match_eligible).length);
    for (const r of [...run.results, ...run.more]) {
      expect(typeof r.reason).toBe('string');
      expect(r.reason).not.toContain(String.fromCharCode(8212));
    }
    expect(run.more.length).toBeLessThanOrEqual(5);
    expect(run.more.every((r) => !isFeaturedCandidate(r.org))).toBe(true);
  });
});
