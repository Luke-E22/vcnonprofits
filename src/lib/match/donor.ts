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
 * Build the donor profile from answers. Answers for questions that are not visible (question 2
 * without "My city" on question 1) and answers naming unknown options are ignored.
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
    countywideBonus,
  };
}
