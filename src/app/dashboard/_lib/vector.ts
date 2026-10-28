// "What you do": organizations.match_vector as plain-language sliders and back (SPEC 5.11, 6.4).
// The page turns the stored vector into 0 to 100 slider values; the action turns the sliders back
// into a vector, keeping giving.money at 1 and the size keys as the seed set them.

import { causeLabel } from '@/data/cause-areas';
import { dimensionLabel } from '@/lib/match/explain';
import {
  BENEFICIARY_KEYS,
  CAUSE_DIMENSION_KEYS,
  HORIZON_KEYS,
  clamp01,
  normalizeVector,
  type MatchVector,
} from '@/lib/match/types';
import { seedSize } from '@/lib/match/vectors';

import type { MatchVectorSliders } from './schemas';
import { EDITABLE_GIVING_KEYS, EDITABLE_VECTOR_KEYS, type EditableVectorKey } from './vector-keys';

export interface SliderDefinition {
  key: EditableVectorKey;
  label: string;
}

export interface SliderGroup {
  id: string;
  legend: string;
  hint: string;
  sliders: SliderDefinition[];
}

const GIVING_LABELS: Record<(typeof EDITABLE_GIVING_KEYS)[number], string> = {
  'giving.time': 'Volunteer opportunities',
  'giving.events': 'Events donors can attend',
};

const HORIZON_LABELS: Record<(typeof HORIZON_KEYS)[number], string> = {
  'horizon.relief': 'Immediate help, such as food, shelter or crisis response',
  'horizon.build': 'Long-term change, such as education, jobs or lasting programs',
};

/** The four groups of sliders, in the order the form shows them. */
export const SLIDER_GROUPS: readonly SliderGroup[] = [
  {
    id: 'causes',
    legend: 'Causes',
    hint: 'How much of your work goes to each cause.',
    sliders: CAUSE_DIMENSION_KEYS.map((key) => ({
      key,
      label: causeLabel(key.slice('cause.'.length)),
    })),
  },
  {
    id: 'beneficiaries',
    legend: 'Who you serve',
    hint: 'How much of your work reaches each group of people.',
    sliders: BENEFICIARY_KEYS.map((key) => ({ key, label: dimensionLabel(key) })),
  },
  {
    id: 'giving',
    legend: 'How donors can take part',
    hint: 'How much room you have for volunteers and for donors at events.',
    sliders: EDITABLE_GIVING_KEYS.map((key) => ({ key, label: GIVING_LABELS[key] })),
  },
  {
    id: 'horizons',
    legend: 'When results show',
    hint: 'How much of your work brings help now, and how much builds over years.',
    sliders: HORIZON_KEYS.map((key) => ({ key, label: HORIZON_LABELS[key] })),
  },
];

/** A stored 0 to 1 weight as a whole slider value from 0 to 100. */
export function toSliderValue(weight: number): number {
  return Math.round(clamp01(weight) * 100);
}

/** The slider values for a stored match_vector. A missing or partial vector reads as 0. */
export function sliderValuesFrom(stored: unknown): MatchVectorSliders {
  const vector = normalizeVector(stored);
  return Object.fromEntries(
    EDITABLE_VECTOR_KEYS.map((key) => [key, toSliderValue(vector[key])]),
  ) as MatchVectorSliders;
}

function hasStoredSize(stored: unknown): boolean {
  if (!stored || typeof stored !== 'object') return false;
  const record = stored as Record<string, unknown>;
  return typeof record['size.small'] === 'number' && typeof record['size.established'] === 'number';
}

/**
 * The vector to save: every edited dimension from its slider (value / 100), giving.money at 1, and
 * size.small and size.established kept from the stored vector. An organization with no stored
 * size gets the seed rule from its IRS revenue (SPEC 6.4), never a value from the form.
 */
export function vectorFromSliders(
  sliders: MatchVectorSliders,
  stored: unknown,
  revenueAmount: number | null,
): MatchVector {
  const vector = normalizeVector(stored);
  for (const key of EDITABLE_VECTOR_KEYS) vector[key] = clamp01(sliders[key] / 100);
  vector['giving.money'] = 1;
  if (!hasStoredSize(stored)) {
    const size = seedSize(revenueAmount);
    vector['size.small'] = size['size.small'];
    vector['size.established'] = size['size.established'];
  }
  return vector;
}
