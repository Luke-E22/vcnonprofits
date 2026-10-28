import { describe, expect, it } from 'vitest';
import { CAUSE_AREAS } from '@/data/cause-areas';
import {
  BENEFICIARY_KEYS,
  CAUSE_DIMENSION_KEYS,
  clamp01,
  DEFAULT_MATCH_SETTINGS,
  DIMENSION_GROUPS,
  DIMENSION_KEYS,
  dimensionGroupOf,
  emptyVector,
  GIVING_KEYS,
  HORIZON_KEYS,
  isDimensionKey,
  normalizeVector,
  SIZE_KEYS,
} from './types';

describe('dimension keys', () => {
  it('lists the 21 dimensions of SPEC 6.2 in order, grouped', () => {
    expect(DIMENSION_KEYS).toHaveLength(21);
    expect(DIMENSION_KEYS).toEqual([
      ...CAUSE_DIMENSION_KEYS,
      ...BENEFICIARY_KEYS,
      ...GIVING_KEYS,
      ...HORIZON_KEYS,
      ...SIZE_KEYS,
    ]);
    expect(new Set(DIMENSION_KEYS).size).toBe(21);
  });

  it('cause keys are the cause-areas keys prefixed with cause.', () => {
    expect(CAUSE_DIMENSION_KEYS).toEqual(CAUSE_AREAS.map((c) => `cause.${c.key}`));
  });

  it('every group key starts with its group name', () => {
    for (const [group, keys] of Object.entries(DIMENSION_GROUPS)) {
      for (const key of keys) {
        expect(key.startsWith(`${group}.`)).toBe(true);
        expect(dimensionGroupOf(key)).toBe(group);
      }
    }
  });

  it('isDimensionKey accepts known keys only', () => {
    expect(isDimensionKey('cause.youth')).toBe(true);
    expect(isDimensionKey('youth')).toBe(false);
    expect(isDimensionKey(3)).toBe(false);
  });
});

describe('vectors', () => {
  it('emptyVector has every dimension at 0', () => {
    const v = emptyVector();
    expect(Object.keys(v)).toEqual([...DIMENSION_KEYS]);
    expect(Object.values(v).every((n) => n === 0)).toBe(true);
  });

  it('normalizeVector fills missing keys, clamps and drops junk', () => {
    const v = normalizeVector({
      'cause.youth': 2,
      'size.small': -1,
      'giving.money': 0.5,
      'horizon.build': 'high',
      bogus: 1,
    });
    expect(v['cause.youth']).toBe(1);
    expect(v['size.small']).toBe(0);
    expect(v['giving.money']).toBe(0.5);
    expect(v['horizon.build']).toBe(0);
    expect('bogus' in v).toBe(false);
    expect(Object.keys(v)).toHaveLength(21);
  });

  it('normalizeVector of null or a non-object is the empty vector', () => {
    expect(normalizeVector(null)).toEqual(emptyVector());
    expect(normalizeVector('x')).toEqual(emptyVector());
  });

  it('clamp01 bounds and maps non-finite to 0', () => {
    expect(clamp01(1.2)).toBe(1);
    expect(clamp01(-0.2)).toBe(0);
    expect(clamp01(0.4)).toBe(0.4);
    expect(clamp01(Number.NaN)).toBe(0);
  });
});

describe('default settings', () => {
  it('match the SPEC 4 settings table', () => {
    expect(DEFAULT_MATCH_SETTINGS).toEqual({
      results_count: 3,
      featured_max_slots: 2,
      featured_min_score: 0.3,
      city_penalty: 0.5,
    });
  });
});
