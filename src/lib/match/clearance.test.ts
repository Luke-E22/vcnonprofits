// The founding partner clearance report SPEC 6.6 asks for: how often New West Symphony and
// Startup Ventura score at or above featured_min_score across 200 random answer sets, so Luke can
// tune the threshold. The sample is seeded and reproducible. Serra Cross Conservancy, the third
// founding partner (Luke, October 28, 2026), is Featured only for donors in Ventura, so its line
// counts the sample's Ventura donors alone and carries no 60 percent bar.
//
// The report has to reach plain `pnpm test` output. Vitest's default reporter hides console output
// and annotations from passing tests, so each line is written straight to stdout and also attached
// as a test annotation, which the verbose, junit, html and GitHub reporters display.

import { EOL } from 'node:os';
import { describe, expect, it } from 'vitest';
import { CITIES } from '@/data/cities';
import { NTEE_MAJOR_GROUPS } from '@/data/irs-codes';
import { NTEE_SEED_GROUPS } from '@/data/ntee-map';
import {
  answersSeed,
  isFeaturedCandidate,
  MORE_RESULTS_COUNT,
  rankScored,
  type ScoredOrg,
} from './assemble';
import { buildDonorProfile } from './donor';
import { runMatch } from './index';
import {
  isQuestionVisible,
  OUTSIDE_COUNTY_OPTION_ID,
  QUESTION_BANK,
  QUESTION_BANK_VERSION,
} from './questions';
import { isEligible, scoreOrganization } from './score';
import {
  DEFAULT_MATCH_SETTINGS,
  type Answers,
  type MatchSettings,
  type OrgCandidate,
} from './types';
import {
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  seedVectorFromNtee,
  SERRA_CROSS_CONSERVANCY_EIN,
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

/** As supabase/seed.sql writes it: a founding partner serving Ventura only, not countywide. */
const serraCross = makeOrg({
  id: 'founding-serra-cross-conservancy',
  slug: 'serra-cross-conservancy-ventura',
  name: 'Serra Cross Conservancy',
  city_normalized: 'Ventura',
  cities_served: ['Ventura'],
  countywide: false,
  featured_active: true,
  founding_partner: true,
  vector: FOUNDING_PARTNER_VECTORS[SERRA_CROSS_CONSERVANCY_EIN],
});

/**
 * Serra Cross Conservancy before October 28, 2026: the ordinary IRS row the import wrote, with
 * the same seed vector, not Featured, and no cities_served (the import never writes them).
 */
const serraCrossIrsRow = makeOrg({
  ...serraCross,
  cities_served: [],
  featured_active: false,
  founding_partner: false,
});

/**
 * Answer every visible question, in bank order, each option equally likely. Since bank version 2
 * that is all twelve, the city question first, so every donor answers q2 and about one in twelve
 * chooses Outside the county.
 */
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
  const candidates = [...organicPool(), newWest, startupVentura, serraCross];
  const rng = mulberry32(SEED);
  const answerSets = Array.from({ length: RUNS }, () => randomAnswers(rng));

  it('the random sample is reproducible from the seed and answers every visible question', () => {
    const again = mulberry32(SEED);
    const replay = Array.from({ length: RUNS }, () => randomAnswers(again));
    expect(replay).toEqual(answerSets);
    for (const answers of answerSets) {
      expect(Object.keys(answers)).toEqual(QUESTION_BANK.map((question) => question.id));
      expect(answers.q2).toBeDefined();
    }
    expect(answerSets.some((a) => a.q1 === 'my_city')).toBe(true);
    expect(answerSets.some((a) => a.q1 === 'across_county')).toBe(true);
    expect(answerSets.some((a) => a.q2 === OUTSIDE_COUNTY_OPTION_ID)).toBe(true);
    expect(answerSets.some((a) => a.q1 === 'my_city' && a.q2 === OUTSIDE_COUNTY_OPTION_ID)).toBe(
      true,
    );
    // A donor with a county city who chose Near where I live is scored with the city penalty.
    expect(answerSets.some((a) => a.q1 === 'my_city' && a.q2 !== OUTSIDE_COUNTY_OPTION_ID)).toBe(
      true,
    );
    // Ventura donors, for the Serra Cross Conservancy line, both near home and across the county.
    expect(answerSets.some((a) => a.q2 === 'ventura' && a.q1 === 'my_city')).toBe(true);
    expect(answerSets.some((a) => a.q2 === 'ventura' && a.q1 !== 'my_city')).toBe(true);
  });

  it(`New West Symphony and Startup Ventura each clear ${THRESHOLD} on at least ${MIN_CLEARANCE * 100}% of ${RUNS} runs, Serra Cross Conservancy is reported for Ventura donors only, and every run has an organic result`, async ({
    annotate,
  }) => {
    const newWestScores: number[] = [];
    const startupScores: number[] = [];
    const serraCrossVenturaScores: number[] = [];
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

      // Serra Cross Conservancy is shown only to Ventura donors, and only as Featured.
      if (run.donor.homeCity === 'Ventura') {
        serraCrossVenturaScores.push(scoreOrganization(run.donor, serraCross, SETTINGS));
      } else {
        expect(run.resultOrgIds).not.toContain(serraCross.id);
        expect(run.more.map((r) => r.org.id)).not.toContain(serraCross.id);
      }
    }

    const nws = summarize('New West Symphony', newWestScores);
    const sv = summarize('Startup Ventura', startupScores);
    expect(serraCrossVenturaScores.length).toBeGreaterThan(0);
    const serra = summarize(
      'Serra Cross Conservancy, Ventura donors only',
      serraCrossVenturaScores,
    );
    const lines = [
      nws.line,
      sv.line,
      serra.line,
      `Featured slots filled across ${RUNS} runs: ${featuredShown} of ${RUNS * SETTINGS.featured_max_slots} possible`,
    ];
    for (const line of lines) {
      report(line);
      await annotate(line);
    }

    // The SPEC 6.6 bar is for the two SPEC 6.4 partners. Serra Cross's line is for tuning only.
    expect(nws.cleared).toBeGreaterThanOrEqual(MIN_CLEARANCE);
    expect(sv.cleared).toBeGreaterThanOrEqual(MIN_CLEARANCE);
  });

  it('runMatch filters ineligible candidates and explains every result', () => {
    const run = runMatch(answerSets[0], candidates);
    expect(run.questionBankVersion).toBe(QUESTION_BANK_VERSION);
    expect(run.questionBankVersion).toBe(2);
    expect(run.scoredCount).toBe(candidates.filter((c) => c.donor_match_eligible).length);
    for (const r of [...run.results, ...run.more]) {
      expect(typeof r.reason).toBe('string');
      expect(r.reason).not.toContain(String.fromCharCode(8212));
    }
    expect(run.more.length).toBeLessThanOrEqual(5);
    expect(run.more.every((r) => !isFeaturedCandidate(r.org))).toBe(true);
  });
});

/** Where an organization sits on the results page: its slot and whether it is Featured. */
interface Placement {
  index: number;
  featured: boolean;
}

interface Assembled {
  featuredOrgIds: string[];
  resultOrgIds: string[];
  moreOrgIds: string[];
}

function placementOf(assembled: Assembled, orgId: string): Placement {
  return {
    index: assembled.resultOrgIds.indexOf(orgId),
    featured: assembled.featuredOrgIds.includes(orgId),
  };
}

/**
 * Result assembly as it stood before the Featured city rule (October 28, 2026): SPEC 6.6 steps 1
 * to 6 with no home city, kept here as the "before" of the comparison below.
 */
function assembleBeforeCityRule(
  scored: readonly ScoredOrg[],
  settings: Readonly<MatchSettings>,
  seed: number,
): Assembled {
  const ranked = rankScored(scored, seed);
  const resultsCount = Math.max(0, Math.floor(settings.results_count));
  const featuredCap = Math.max(
    0,
    Math.min(Math.floor(settings.featured_max_slots), resultsCount - 1),
  );
  const featuredPicks = ranked
    .filter((entry) => isFeaturedCandidate(entry.org) && entry.score >= settings.featured_min_score)
    .slice(0, featuredCap);
  const organic = ranked.filter((entry) => !isFeaturedCandidate(entry.org));
  const organicShown = organic.slice(0, Math.max(0, resultsCount - featuredPicks.length));
  return {
    featuredOrgIds: featuredPicks.map((entry) => entry.org.id),
    resultOrgIds: [...featuredPicks, ...organicShown].map((entry) => entry.org.id),
    moreOrgIds: organic
      .slice(organicShown.length, organicShown.length + MORE_RESULTS_COUNT)
      .map((entry) => entry.org.id),
  };
}

/** The same answers through the assembly in place before the city rule. */
function runBeforeCityRule(answers: Answers, candidates: readonly OrgCandidate[]): Assembled {
  const donor = buildDonorProfile(answers);
  const scored = candidates
    .filter(isEligible)
    .map((org) => ({ org, score: scoreOrganization(donor, org, SETTINGS) }));
  return assembleBeforeCityRule(scored, SETTINGS, answersSeed(answers));
}

function runAfterCityRule(answers: Answers, candidates: readonly OrgCandidate[]): Assembled {
  const run = runMatch(answers, candidates, SETTINGS);
  return {
    featuredOrgIds: run.featuredOrgIds,
    resultOrgIds: run.resultOrgIds,
    moreOrgIds: run.more.map((r) => r.org.id),
  };
}

describe('the Featured city rule leaves New West Symphony and Startup Ventura where they were', () => {
  const rng = mulberry32(SEED);
  const answerSets = Array.from({ length: RUNS }, () => randomAnswers(rng));
  const countywidePartners = [newWest, startupVentura];

  it(`gives identical results before and after the rule on ${RUNS} answer sets when the Featured organizations are countywide`, () => {
    // The pool as it stood before October 28, 2026: Serra Cross Conservancy an ordinary IRS row.
    const candidates = [...organicPool(), newWest, startupVentura, serraCrossIrsRow];
    for (const answers of answerSets) {
      const before = runBeforeCityRule(answers, candidates);
      const after = runAfterCityRule(answers, candidates);
      expect(after).toEqual(before);
      for (const partner of countywidePartners) {
        expect(placementOf(after, partner.id), partner.name).toEqual(
          placementOf(before, partner.id),
        );
      }
    }
  });

  it(`keeps their placements for every donor outside Ventura once Serra Cross Conservancy is a founding partner`, async ({
    annotate,
  }) => {
    const before = [...organicPool(), newWest, startupVentura, serraCrossIrsRow];
    const after = [...organicPool(), newWest, startupVentura, serraCross];
    let venturaRuns = 0;
    let serraFeatured = 0;
    let partnerDisplaced = 0;
    for (const answers of answerSets) {
      const was = runBeforeCityRule(answers, before);
      const is = runAfterCityRule(answers, after);
      const moved = countywidePartners.some(
        (partner) =>
          JSON.stringify(placementOf(is, partner.id)) !==
          JSON.stringify(placementOf(was, partner.id)),
      );
      if (buildDonorProfile(answers).homeCity === 'Ventura') {
        venturaRuns += 1;
        if (is.featuredOrgIds.includes(serraCross.id)) serraFeatured += 1;
        const displaced = countywidePartners.some(
          (partner) =>
            placementOf(was, partner.id).featured && !placementOf(is, partner.id).featured,
        );
        if (displaced) partnerDisplaced += 1;
        continue;
      }
      expect(moved, JSON.stringify(answers)).toBe(false);
      expect(is.featuredOrgIds).toEqual(was.featuredOrgIds);
      expect([...is.resultOrgIds, ...is.moreOrgIds]).not.toContain(serraCross.id);
    }
    expect(venturaRuns).toBeGreaterThan(0);
    const line = `Serra Cross Conservancy took a Featured slot in ${serraFeatured} of ${venturaRuns} Ventura donor runs, displacing New West Symphony or Startup Ventura in ${partnerDisplaced}; their placements are unchanged in the other ${RUNS - venturaRuns} runs`;
    report(line);
    await annotate(line);
  });
});
