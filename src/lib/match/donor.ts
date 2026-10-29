// Turn quiz answers into a DonorProfile (SPEC 6.6, first line): sum the chosen options' weights,
// scale each group so its largest value is 1, read the city and the countywide bonus.

import { isQuestionVisible, QUESTION_BANK, selectedOption, type Question } from './questions';
import {
  DIMENSION_GROUP_NAMES,
  DIMENSION_GROUPS,
  emptyVector,
  type Answers,
  type DonorProfile,
  type MatchVector,
} from './types';

/**
 * Scale each group (cause, beneficiary, giving, horizon, size) so its maximum is 1. A group that is
 * all zeros stays zero. Returns a new vector.
 */
export function normalizeGroups(vector: Readonly<MatchVector>): MatchVector {
  const out = { ...vector };
  for (const group of DIMENSION_GROUP_NAMES) {
    const keys = DIMENSION_GROUPS[group];
    let max = 0;
    for (const key of keys) max = Math.max(max, out[key]);
    if (max <= 0) continue;
    for (const key of keys) out[key] = out[key] / max;
  }
  return out;
}

/**
 * Build the donor profile from answers. Answers for questions that are not visible and answers
 * naming unknown options are ignored. The city is set only when q1 is my_city ("Near where I
 * live") and the city question (q2) names a county option; "Outside the county", or any other q1
 * answer, leaves it null and the city penalty off (SPEC 6.6). City options carry no weights, so a
 * version 1 answer set, where q2 was asked only after my_city, builds the same profile it did.
 *
 * homeCity is the county option q2 names whatever q1 is, and null for Outside the county or a
 * version 1 answer set without q2. Only result assembly reads it (the Featured city rule).
 */
export function buildDonorProfile(
  answers: Answers,
  bank: readonly Question[] = QUESTION_BANK,
): DonorProfile {
  const vector = emptyVector();
  let countywideBonus = 0;
  let wantsCity = false;
  let chosenCity: DonorProfile['city'] = null;

  for (const question of bank) {
    if (!isQuestionVisible(question, answers)) continue;
    const option = selectedOption(question, answers);
    if (!option) continue;

    for (const [key, weight] of Object.entries(option.weights)) {
      if (typeof weight === 'number' && key in vector) {
        vector[key as keyof MatchVector] += weight;
      }
    }
    if (option.countywideBonus) countywideBonus += option.countywideBonus;
    if (option.city) wantsCity = true;
    if (question.kind === 'city-select' && option.cityOption) chosenCity = option.cityOption;
  }

  return {
    vector: normalizeGroups(vector),
    city: wantsCity ? chosenCity : null,
    homeCity: chosenCity,
    countywideBonus,
  };
}
