import { describe, expect, it } from 'vitest';

import { DIMENSION_KEYS } from '@/lib/match/types';
import { FOUNDING_PARTNER_VECTORS, STARTUP_VENTURA_EIN } from '@/lib/match/vectors';

import type { MatchVectorSliders } from './schemas';
import { SLIDER_GROUPS, sliderValuesFrom, toSliderValue, vectorFromSliders } from './vector';
import { EDITABLE_VECTOR_KEYS } from './vector-keys';

function allSliders(value: number): MatchVectorSliders {
  return Object.fromEntries(EDITABLE_VECTOR_KEYS.map((key) => [key, value])) as MatchVectorSliders;
}

describe('slider groups', () => {
  it('cover every editable dimension once, in plain words', () => {
    const keys = SLIDER_GROUPS.flatMap((group) => group.sliders.map((slider) => slider.key));
    expect(keys).toEqual([...EDITABLE_VECTOR_KEYS]);
    const labels = SLIDER_GROUPS.flatMap((group) => group.sliders.map((slider) => slider.label));
    expect(labels).toContain('Arts and culture');
    expect(labels).toContain('Children and teens');
    expect(labels).toContain('Volunteer opportunities');
    expect(labels.every((label) => !label.includes('.'))).toBe(true);
  });
});

describe('sliderValuesFrom', () => {
  it('turns stored weights into whole numbers from 0 to 100', () => {
    const vector = FOUNDING_PARTNER_VECTORS[STARTUP_VENTURA_EIN];
    const values = sliderValuesFrom(vector);
    expect(values['cause.economic_opportunity']).toBe(100);
    expect(values['cause.education']).toBe(60);
    expect(values['horizon.relief']).toBe(10);
    expect(Object.keys(values)).toEqual([...EDITABLE_VECTOR_KEYS]);
  });

  it('reads a missing vector as zeros', () => {
    expect(Object.values(sliderValuesFrom(null)).every((value) => value === 0)).toBe(true);
    expect(toSliderValue(0.333)).toBe(33);
    expect(toSliderValue(7)).toBe(100);
  });
});

describe('vectorFromSliders', () => {
  it('sets every edited dimension, keeps giving.money at 1 and the stored size', () => {
    const stored = { 'size.small': 1, 'size.established': 0, 'giving.money': 0.2 };
    const sliders = allSliders(40);
    sliders['cause.animals'] = 100;
    const vector = vectorFromSliders(sliders, stored, 5_000_000);
    expect(vector['cause.animals']).toBe(1);
    expect(vector['cause.youth']).toBe(0.4);
    expect(vector['horizon.build']).toBe(0.4);
    expect(vector['giving.money']).toBe(1);
    expect(vector['size.small']).toBe(1);
    expect(vector['size.established']).toBe(0);
    expect(Object.keys(vector).sort()).toEqual([...DIMENSION_KEYS].sort());
  });

  it('seeds size from IRS revenue only when the stored vector has none', () => {
    const vector = vectorFromSliders(allSliders(0), null, 2_500_000);
    expect(vector['size.small']).toBe(0);
    expect(vector['size.established']).toBe(1);
    const unknown = vectorFromSliders(allSliders(0), {}, null);
    expect(unknown['size.small']).toBe(0.5);
    expect(unknown['size.established']).toBe(0.5);
  });
});
