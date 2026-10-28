import { describe, expect, it } from 'vitest';
import {
  REVENUE_BANDS,
  revenueBand,
  revenueBandForSizeFilter,
  revenueBandLabel,
  sizeFilterOptions,
} from './revenue-bands';

describe('revenueBand', () => {
  it('uses the exact band strings from SPEC 4', () => {
    expect(REVENUE_BANDS).toEqual([
      'Small organization',
      'Under $250K',
      '$250K to $1M',
      '$1M to $5M',
      '$5M to $10M',
      'Over $10M',
    ]);
  });

  it('bands every boundary', () => {
    expect(revenueBand(0)).toBe('Small organization');
    expect(revenueBand(49_999)).toBe('Small organization');
    expect(revenueBand(50_000)).toBe('Under $250K');
    expect(revenueBand(249_999)).toBe('Under $250K');
    expect(revenueBand(250_000)).toBe('$250K to $1M');
    expect(revenueBand(999_999)).toBe('$250K to $1M');
    expect(revenueBand(1_000_000)).toBe('$1M to $5M');
    expect(revenueBand(4_999_999)).toBe('$1M to $5M');
    expect(revenueBand(5_000_000)).toBe('$5M to $10M');
    expect(revenueBand(9_999_999)).toBe('$5M to $10M');
    expect(revenueBand(10_000_000)).toBe('Over $10M');
    expect(revenueBand(250_000_000)).toBe('Over $10M');
  });

  it('treats a negative amount as a small organization', () => {
    expect(revenueBand(-1_200)).toBe('Small organization');
  });

  it('bands New West Symphony at $1M to $5M', () => {
    expect(revenueBand(1_916_153, '01')).toBe('$1M to $5M');
  });

  it('applies the Form 990-N rule when the amount is absent', () => {
    expect(revenueBand(null, '02')).toBe('Small organization');
    expect(revenueBand(undefined, '02')).toBe('Small organization');
    expect(revenueBand(null, '01')).toBeNull();
    expect(revenueBand(null, '')).toBeNull();
    expect(revenueBand(null)).toBeNull();
    expect(revenueBand(Number.NaN)).toBeNull();
  });

  it('prefers the amount over the filing code when both are present', () => {
    expect(revenueBand(300_000, '02')).toBe('$250K to $1M');
  });
});

describe('revenueBandLabel', () => {
  it('formats OrgCard metadata', () => {
    expect(revenueBandLabel('$1M to $5M')).toBe('Revenue $1M to $5M');
    expect(revenueBandLabel('Under $250K')).toBe('Revenue under $250K');
    expect(revenueBandLabel('Over $10M')).toBe('Revenue over $10M');
    expect(revenueBandLabel('Small organization')).toBe('Small organization');
    expect(revenueBandLabel(null)).toBe('Revenue unknown');
    expect(revenueBandLabel(undefined)).toBe('Revenue unknown');
  });
});

describe('sizeFilterOptions', () => {
  it('offers every band once with a URL-safe value', () => {
    expect(sizeFilterOptions.map((option) => option.band)).toEqual([...REVENUE_BANDS]);
    for (const option of sizeFilterOptions) {
      expect(option.value).toMatch(/^[a-z0-9-]+$/);
      expect(revenueBandForSizeFilter(option.value)).toBe(option.band);
    }
    expect(revenueBandForSizeFilter('huge')).toBeNull();
    expect(revenueBandForSizeFilter(null)).toBeNull();
  });
});
