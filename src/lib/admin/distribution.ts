// Donor Match score distribution for the admin (SPEC 5.12, 6.6): for each organization whose
// Featured placement is live, how often it was shown as Featured across the last saved quizzes,
// and how often it would clear the Featured threshold with today's settings. Scores are recomputed
// from each result's stored donor_vector with scoreOrganization, with the city and the countywide
// bonus read back from the stored answers. Pure: no database.

import { buildDonorProfile } from '@/lib/match/donor';
import { answerIssues } from '@/lib/match/questions';
import { isEligible, scoreOrganization } from '@/lib/match/score';
import {
  normalizeVector,
  type Answers,
  type DonorProfile,
  type MatchSettings,
  type OrgCandidate,
} from '@/lib/match/types';

/** How many recent quiz results the distribution reads (SPEC 5.12). */
export const DISTRIBUTION_SAMPLE_SIZE = 500;

/** The quiz_results columns the distribution needs. */
export interface StoredQuizResult {
  answers: unknown;
  donor_vector: unknown;
  featured_org_ids: string[] | null;
}

export interface DistributionRow {
  id: string;
  name: string;
  slug: string;
  /** Results that showed this organization in a Featured slot. */
  shownFeatured: number;
  /** Results in which its recomputed score reached featured_min_score. */
  clearedThreshold: number;
  /** How many results were read. */
  sample: number;
}

/** Answers from a stored jsonb value: only string option ids are kept. */
export function answersFrom(value: unknown): Answers {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const answers: Answers = {};
  for (const [question, option] of Object.entries(value as Record<string, unknown>)) {
    if (typeof option === 'string') answers[question] = option;
  }
  return answers;
}

/**
 * The donor profile a stored result was scored with. The vector is the stored donor_vector when
 * there is one (it already has each group scaled); the city and the countywide bonus are not in
 * the vector, so they come from the stored answers.
 */
export function donorProfileFromStored(
  result: Pick<StoredQuizResult, 'answers' | 'donor_vector'>,
): DonorProfile {
  const fromAnswers = buildDonorProfile(answersFrom(result.answers));
  const hasVector =
    result.donor_vector !== null &&
    typeof result.donor_vector === 'object' &&
    !Array.isArray(result.donor_vector) &&
    Object.keys(result.donor_vector as object).length > 0;
  return {
    vector: hasVector ? normalizeVector(result.donor_vector) : fromAnswers.vector,
    city: fromAnswers.city,
    homeCity: fromAnswers.homeCity,
    countywideBonus: fromAnswers.countywideBonus,
  };
}

/** Featured-eligible organizations: a live Featured placement (featured_active) that can be scored. */
export function featuredEligible(candidates: readonly OrgCandidate[]): OrgCandidate[] {
  return candidates.filter((org) => org.featured_active && isEligible(org));
}

/** The distribution table, one row per Featured-eligible organization, by name. */
export function scoreDistribution(
  candidates: readonly OrgCandidate[],
  results: readonly StoredQuizResult[],
  settings: Readonly<MatchSettings>,
): DistributionRow[] {
  const orgs = featuredEligible(candidates);
  const profiles = results.map(donorProfileFromStored);
  const featuredSets = results.map((result) => new Set(result.featured_org_ids ?? []));
  return orgs
    .map((org) => {
      let shownFeatured = 0;
      let clearedThreshold = 0;
      profiles.forEach((profile, index) => {
        if (featuredSets[index].has(org.id)) shownFeatured += 1;
        if (scoreOrganization(profile, org, settings) >= settings.featured_min_score) {
          clearedThreshold += 1;
        }
      });
      return {
        id: org.id,
        name: org.name,
        slug: org.slug,
        shownFeatured,
        clearedThreshold,
        sample: results.length,
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}

/**
 * A pasted answer set: a JSON object of question id to option id that POST /api/match would accept
 * (answerIssues), so every question is answered, the city question (q2) included, with one of its
 * own option ids. Throws with a plain message. A saved result previewed by id is not checked, so a
 * version 1 result without q2 still previews.
 */
export function parseAnswersJson(text: string): Answers {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(
      'The answers are not valid JSON. Paste an object with an answer to all twelve questions, such as {"q2": "outside_county", "q1": "across_county", "q3": "culture"} and the rest to q12.',
    );
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('The answers must be a JSON object of question ids to option ids.');
  }
  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0) throw new Error('The answers are empty.');
  const answers: Answers = {};
  for (const [question, option] of entries) {
    if (typeof option !== 'string') {
      throw new Error(`The answer to ${question} must be an option id in quotes.`);
    }
    answers[question] = option;
  }
  const issues = answerIssues(answers);
  if (issues.length > 0) {
    throw new Error(
      `The quiz would not send these answers. ${issues.map((issue) => issue.message).join(' ')}`,
    );
  }
  return answers;
}
