// The Donor Match dimensions a member edits in "What you do" (SPEC 5.11, 6.2, 6.4): the ten
// causes, the four beneficiaries, giving time and events, and the two horizons. giving.money stays
// 1 for every organization and the two size keys stay as the seed set them from IRS revenue.

import {
  BENEFICIARY_KEYS,
  CAUSE_DIMENSION_KEYS,
  HORIZON_KEYS,
  type BeneficiaryKey,
  type CauseDimensionKey,
  type HorizonKey,
} from '@/lib/match/types';

export type EditableVectorKey =
  CauseDimensionKey | BeneficiaryKey | 'giving.time' | 'giving.events' | HorizonKey;

export const EDITABLE_GIVING_KEYS = ['giving.time', 'giving.events'] as const;

export const EDITABLE_VECTOR_KEYS: readonly EditableVectorKey[] = [
  ...CAUSE_DIMENSION_KEYS,
  ...BENEFICIARY_KEYS,
  ...EDITABLE_GIVING_KEYS,
  ...HORIZON_KEYS,
];
