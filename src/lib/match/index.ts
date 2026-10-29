// Donor Match's pure logic. The API route and the pages import from here.

import { answersSeed, assembleResults, type MatchResult, type ScoredOrg } from './assemble';
import { buildDonorProfile } from './donor';
import { explainMatch } from './explain';
import { QUESTION_BANK_VERSION } from './questions';
import { isEligible, scoreOrganization } from './score';
import {
  DEFAULT_MATCH_SETTINGS,
  type Answers,
  type DonorProfile,
  type MatchSettings,
  type OrgCandidate,
} from './types';

export * from './types';
export * from './questions';
export * from './donor';
export * from './score';
export * from './assemble';
export * from './explain';
export * from './vectors';

export interface ExplainedScoredOrg extends ScoredOrg {
  /** The "Why this matched" line. */
  reason: string;
}

export interface ExplainedResult extends MatchResult {
  reason: string;
}

export interface MatchRun {
  questionBankVersion: number;
  donor: DonorProfile;
  results: ExplainedResult[];
  more: ExplainedScoredOrg[];
  featuredOrgIds: string[];
  resultOrgIds: string[];
  /** How many candidates were eligible and scored. */
  scoredCount: number;
}

/**
 * Build the profile, filter to eligible candidates, score, assemble and explain, in one call.
 * Equal scores are ordered by a seed taken from the answers (answersSeed), so the same answers
 * always give the same results.
 */
export function runMatch(
  answers: Answers,
  candidates: readonly OrgCandidate[],
  settings: Readonly<MatchSettings> = DEFAULT_MATCH_SETTINGS,
): MatchRun {
  const donor = buildDonorProfile(answers);
  const scored: ScoredOrg[] = candidates
    .filter(isEligible)
    .map((org) => ({ org, score: scoreOrganization(donor, org, settings) }));
  const assembled = assembleResults(scored, settings, answersSeed(answers), donor.homeCity);
  const explain = <T extends ScoredOrg>(entry: T): T & { reason: string } => ({
    ...entry,
    reason: explainMatch(donor, entry.org),
  });
  return {
    questionBankVersion: QUESTION_BANK_VERSION,
    donor,
    results: assembled.results.map(explain),
    more: assembled.more.map(explain),
    featuredOrgIds: assembled.featuredOrgIds,
    resultOrgIds: assembled.resultOrgIds,
    scoredCount: scored.length,
  };
}
