// Turn scored organizations into the results page (SPEC 6.6, result assembly, steps 1 to 6).

import { DEFAULT_MATCH_SETTINGS, type MatchSettings, type OrgCandidate } from './types';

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

/** Highest score first; ties by name, then id, so results are stable. */
export function rankScored(scored: readonly ScoredOrg[]): ScoredOrg[] {
  const best = new Map<string, ScoredOrg>();
  for (const entry of scored) {
    const seen = best.get(entry.org.id);
    if (!seen || entry.score > seen.score) best.set(entry.org.id, entry);
  }
  return [...best.values()].sort(
    (a, b) =>
      b.score - a.score || a.org.name.localeCompare(b.org.name) || a.org.id.localeCompare(b.org.id),
  );
}

export function assembleResults(
  scored: readonly ScoredOrg[],
  settings: Readonly<MatchSettings> = DEFAULT_MATCH_SETTINGS,
): AssembledResults {
  const ranked = rankScored(scored);
  const resultsCount = Math.max(0, Math.floor(settings.results_count));

  // Step 5 first: at least one slot is always organic, so Featured gets at most results_count - 1.
  const featuredCap = Math.max(
    0,
    Math.min(Math.floor(settings.featured_max_slots), resultsCount - 1),
  );

  // Steps 2 and 3: Featured organizations that clear the threshold, highest first.
  const featuredPicks = ranked
    .filter((entry) => isFeaturedCandidate(entry.org) && entry.score >= settings.featured_min_score)
    .slice(0, featuredCap);

  // Step 4: organic results are organizations without Featured status. A Featured organization
  // that did not clear the threshold or did not win a slot is not shown unlabeled.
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
