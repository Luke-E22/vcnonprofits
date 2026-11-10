// Turn scored organizations into the results page (SPEC 6.6, result assembly, steps 1 to 6), with
// one rule SPEC 6.6 does not have: a Featured organization that is not countywide takes a Featured
// slot only for a donor whose home city it serves (Luke, October 28, 2026).

import type { CityOption } from '@/data/cities';
import { servesCity } from './score';
import {
  DEFAULT_MATCH_SETTINGS,
  type Answers,
  type MatchSettings,
  type OrgCandidate,
} from './types';

export interface ScoredOrg {
  org: OrgCandidate;
  score: number;
}

export interface MatchResult extends ScoredOrg {
  /** True when the organization fills a Featured slot and must carry the gold Featured Tag. */
  featured: boolean;
}

export interface AssembledResults {
  /** Featured placements first, then organic, in display order. */
  results: MatchResult[];
  /** The next five organic results after the ones shown, for "See five more matches". */
  more: ScoredOrg[];
  featuredOrgIds: string[];
  resultOrgIds: string[];
}

export const MORE_RESULTS_COUNT = 5;

/** SPEC 6.6 step 2: Featured with an active membership (featured_active), or a founding partner. */
export function isFeaturedCandidate(org: Readonly<OrgCandidate>): boolean {
  return org.featured_active || org.founding_partner;
}

/**
 * The Featured city rule (Luke, October 28, 2026): a Featured organization may take a Featured
 * slot for a donor when it is countywide, or when it serves the donor's home city (the county
 * option the donor named in q2; servesCity reads cities_served, or city_normalized when that is
 * empty). A donor with no home city, outside the county or a version 1 answer set without q2,
 * reaches countywide Featured organizations only. Scoring and the SPEC 6.6 city penalty do not
 * change.
 */
export function featuredReaches(org: Readonly<OrgCandidate>, homeCity: CityOption | null): boolean {
  if (org.countywide) return true;
  return homeCity !== null && servesCity(org, homeCity);
}

const FNV_OFFSET_BASIS = 0x811c9dc5;
const FNV_PRIME = 0x01000193;

/** 32-bit FNV-1a over a string's UTF-16 code units, continuing from a given state. */
function fnv1a(text: string, state: number = FNV_OFFSET_BASIS): number {
  let hash = state >>> 0;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, FNV_PRIME) >>> 0;
  }
  return hash;
}

/**
 * A fingerprint of a donor's answers, used as the tie-break seed: the same answers give the same
 * seed whatever order their keys arrive in, and different answers almost always give another.
 */
export function answersSeed(answers: Readonly<Answers>): number {
  const canonical = Object.keys(answers)
    .sort()
    .map((key) => `${key}=${answers[key]}`)
    .join('&');
  return fnv1a(canonical);
}

/** Where an organization falls among equal scores for one seed: a stable hash of its id. */
export function tieBreakKey(orgId: string, seed: number): number {
  return fnv1a(orgId, fnv1a(String(seed >>> 0)));
}

/**
 * How close two scores must be to count as tied. An organization with no website and no Donate link
 * leaves a donor with nowhere to go, so among ties the one a donor can act on goes first (Luke,
 * November 10, 2026). Zero means only equal scores tie. A vector is an estimate, so a small band
 * would be defensible: on 300 sample donors, 0.03 takes the top three results a donor can act on
 * from 50 to 71 percent, at an average cost of 0.006 of score per changed slot. Widening it is
 * Luke's call.
 */
export const NEAR_TIE_BAND = 0;

/**
 * Highest score first, an organization a donor can act on ranking as if its score were actBand
 * higher. That is only the sort key: an entry keeps its real score, which the threshold reads.
 * Equal ranking scores put an organization a donor can act on first, then a verified one, then
 * order by a hash of the organization id seeded with the donor's answers (answersSeed), then by id.
 * So a tie never falls back to alphabetical order, which would favor the same names in every
 * result, yet one set of answers always gives the same order. One entry per organization, its
 * highest score.
 */
export function rankScored(
  scored: readonly ScoredOrg[],
  seed: number = 0,
  actBand: number = NEAR_TIE_BAND,
): ScoredOrg[] {
  const rankingScore = ({ org, score }: ScoredOrg): number =>
    org.can_act === true ? score + actBand : score;
  const best = new Map<string, ScoredOrg>();
  for (const entry of scored) {
    const seen = best.get(entry.org.id);
    if (!seen || entry.score > seen.score) best.set(entry.org.id, entry);
  }
  const keys = new Map<string, number>();
  for (const id of best.keys()) keys.set(id, tieBreakKey(id, seed));
  return [...best.values()].sort(
    (a, b) =>
      rankingScore(b) - rankingScore(a) ||
      Number(b.org.can_act === true) - Number(a.org.can_act === true) ||
      Number(b.org.verified === true) - Number(a.org.verified === true) ||
      (keys.get(a.org.id) ?? 0) - (keys.get(b.org.id) ?? 0) ||
      (a.org.id < b.org.id ? -1 : a.org.id > b.org.id ? 1 : 0),
  );
}

/**
 * Steps 1 to 6 of SPEC 6.6 result assembly. seed breaks ties between equal scores (rankScored);
 * runMatch passes answersSeed(answers). homeCity is the donor's home city (DonorProfile.homeCity)
 * for the Featured city rule (featuredReaches); runMatch passes it. Left out, it is null, so only
 * countywide Featured organizations can take a slot.
 */
export function assembleResults(
  scored: readonly ScoredOrg[],
  settings: Readonly<MatchSettings> = DEFAULT_MATCH_SETTINGS,
  seed: number = 0,
  homeCity: CityOption | null = null,
): AssembledResults {
  const ranked = rankScored(scored, seed);
  const resultsCount = Math.max(0, Math.floor(settings.results_count));

  // Step 5 first: at least one slot is always organic, so Featured gets at most results_count - 1.
  const featuredCap = Math.max(
    0,
    Math.min(Math.floor(settings.featured_max_slots), resultsCount - 1),
  );

  // Steps 2 and 3: Featured organizations that clear the threshold and reach the donor's home
  // city (featuredReaches), highest score first. A wider tie band would order organic results
  // only, so it could never move one paid placement ahead of another.
  const featuredPicks = rankScored(scored, seed, 0)
    .filter(
      (entry) =>
        isFeaturedCandidate(entry.org) &&
        entry.score >= settings.featured_min_score &&
        featuredReaches(entry.org, homeCity),
    )
    .slice(0, featuredCap);

  // Step 4: organic results are organizations without Featured status. A Featured organization
  // that did not clear the threshold, does not reach the donor's home city or did not win a slot
  // is not shown unlabeled.
  const organic = ranked.filter((entry) => !isFeaturedCandidate(entry.org));
  const organicShown = organic.slice(0, Math.max(0, resultsCount - featuredPicks.length));

  const results: MatchResult[] = [
    ...featuredPicks.map((entry) => ({ ...entry, featured: true })),
    ...organicShown.map((entry) => ({ ...entry, featured: false })),
  ];

  return {
    results,
    more: organic.slice(organicShown.length, organicShown.length + MORE_RESULTS_COUNT),
    featuredOrgIds: featuredPicks.map((entry) => entry.org.id),
    resultOrgIds: results.map((entry) => entry.org.id),
  };
}
