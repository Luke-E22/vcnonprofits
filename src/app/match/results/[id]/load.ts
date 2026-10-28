// What a results page and its email both need from a saved quiz result (SPEC 5.3): the shown
// matches and the next five, each with its Featured flag and its "Why this matched" line.

import 'server-only';

import { readMatchSettings } from '@/app/api/match/settings';
import { data } from '@/lib/data';
import { isUuid, toOrgCandidate } from '@/lib/data/shared';
import type { MatchResultOrganization } from '@/lib/data/types';
import {
  buildDonorProfile,
  DEFAULT_MATCH_SETTINGS,
  explainMatch,
  MORE_RESULTS_COUNT,
  type Answers,
  type DonorProfile,
} from '@/lib/match';
import type { QuizResult } from '@/lib/supabase/types';

export interface MatchCard {
  org: MatchResultOrganization;
  /** True when the organization filled a Featured slot (quiz_results.featured_org_ids). */
  featured: boolean;
  /** The "Why this matched" line; empty when nothing overlaps. */
  why: string;
}

export interface LoadedMatchResults {
  result: QuizResult;
  donor: DonorProfile;
  /** The results shown in a row, Featured placements first. */
  shown: MatchCard[];
  /** The next organic results, for "See five more matches". */
  more: MatchCard[];
}

/** quiz_results.answers is jsonb; keep the string answers and drop anything else. */
export function answersFromJson(value: unknown): Answers {
  const answers: Answers = {};
  if (!value || typeof value !== 'object' || Array.isArray(value)) return answers;
  for (const [questionId, optionId] of Object.entries(value)) {
    if (typeof optionId === 'string') answers[questionId] = optionId;
  }
  return answers;
}

/** quiz_results.shown_count as a usable count, or null for a row saved before the column existed. */
function savedShownCount(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : null;
}

/**
 * Split result_org_ids, which the API saves as the shown results followed by up to
 * MORE_RESULTS_COUNT more (src/app/api/match/route.ts), into the two lists.
 *
 * The API records how many were shown in quiz_results.shown_count, so a result keeps the split it
 * was assembled with when an admin later changes match.results_count. A row saved before that
 * column existed has no count, and its split is read from the list itself: everything before the
 * last five, which a county-sized pool always fills. Only such a row too short for that, from a
 * pool of a handful of organizations, falls back to the current results_count. Either way the
 * Featured placements, which lead the list, are followed by at least one organic result
 * (SPEC 6.6 step 5), on the page and in the email.
 */
export function splitResultIds(
  resultOrgIds: readonly string[],
  featuredOrgIds: readonly string[],
  shownCount: number | null | undefined,
  resultsCount: number,
): { shownIds: string[]; moreIds: string[] } {
  const total = resultOrgIds.length;
  const minimum = Math.min(total, featuredOrgIds.length + 1);
  const saved = savedShownCount(shownCount);
  const beforeMore = total - MORE_RESULTS_COUNT;
  const count =
    saved !== null
      ? Math.min(total, Math.max(minimum, saved))
      : beforeMore >= minimum
        ? beforeMore
        : Math.min(total, Math.max(minimum, Math.floor(resultsCount)));
  return {
    shownIds: resultOrgIds.slice(0, count),
    moreIds: resultOrgIds.slice(count),
  };
}

/**
 * The month of the IRS file the cards' figures come from (stats.as_of), for the source caption.
 * Null when the stats cannot be read, and the caption then names the file without a date.
 */
export async function readSourceMonth(): Promise<string | null> {
  try {
    return (await data.getStats()).asOf;
  } catch (error) {
    console.warn(
      '[match] Could not read the IRS file month for the source line:',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * The results behind an id, or null when the id is not a UUID or no result has it. The donor
 * profile is rebuilt from the saved answers with buildDonorProfile, the same way the API scored
 * them, so the reasons match the scoring. An organization that is no longer active is left out.
 */
export async function loadMatchResults(id: string): Promise<LoadedMatchResults | null> {
  if (!isUuid(id)) return null;
  const result = await data.getQuizResult(id);
  if (!result) return null;

  // The current results_count matters only to a row saved without shown_count.
  const [organizations, resultsCount] = await Promise.all([
    data.getOrganizationsByIds(result.result_org_ids),
    savedShownCount(result.shown_count) === null
      ? readMatchSettings(data).then((settings) => settings.results_count)
      : DEFAULT_MATCH_SETTINGS.results_count,
  ]);
  const donor = buildDonorProfile(answersFromJson(result.answers));
  const featuredIds = new Set(result.featured_org_ids.map((orgId) => orgId.toLowerCase()));
  const byId = new Map(organizations.map((org) => [org.id.toLowerCase(), org]));

  const cardsFor = (ids: readonly string[]): MatchCard[] =>
    ids.flatMap((orgId) => {
      const org = byId.get(orgId.toLowerCase());
      if (!org) return [];
      const featured = featuredIds.has(org.id.toLowerCase());
      return [{ org, featured, why: explainMatch(donor, toOrgCandidate(org, featured)) }];
    });

  const { shownIds, moreIds } = splitResultIds(
    result.result_org_ids,
    result.featured_org_ids,
    result.shown_count,
    resultsCount,
  );
  return { result, donor, shown: cardsFor(shownIds), more: cardsFor(moreIds) };
}
