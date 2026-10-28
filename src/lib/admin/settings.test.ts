import { describe, expect, it } from 'vitest';

import { DEFAULT_MATCH_SETTINGS } from '@/lib/match/types';

import { fieldErrorsFrom } from './action-state';
import { parseSettingsForm, settingsFromRows, settingsWrites, toMatchSettings } from './settings';

const VALID = {
  results_count: '3',
  featured_max_slots: '2',
  featured_min_score: '0.30',
  city_penalty: '0.5',
  cap_per_cause: '',
};

function errorsFor(input: Partial<typeof VALID>) {
  const result = parseSettingsForm({ ...VALID, ...input });
  if (result.success) throw new Error('expected the form to be refused');
  return fieldErrorsFrom(result.error);
}

describe('the Donor Match settings form', () => {
  it('accepts the seed values and reads an empty cap as no cap', () => {
    const result = parseSettingsForm(VALID);
    expect(result.success).toBe(true);
    if (!result.success) return;
    expect(result.data).toEqual({
      results_count: 3,
      featured_max_slots: 2,
      featured_min_score: 0.3,
      city_penalty: 0.5,
      cap_per_cause: null,
    });
    expect(toMatchSettings(result.data)).toEqual(DEFAULT_MATCH_SETTINGS);
  });

  it('accepts a cap', () => {
    const result = parseSettingsForm({ ...VALID, cap_per_cause: '4' });
    expect(result.success && result.data.cap_per_cause).toBe(4);
  });

  it('refuses a results count outside 1 to 10 or not whole', () => {
    expect(errorsFor({ results_count: '0' }).results_count).toBe(
      'The results count must be from 1 to 10.',
    );
    expect(errorsFor({ results_count: '11' }).results_count).toMatch(/from 1 to 10/);
    expect(errorsFor({ results_count: '2.5' }).results_count).toBe(
      'The results count must be a whole number.',
    );
  });

  it('keeps one organic slot: Featured slots must be fewer than results', () => {
    expect(errorsFor({ results_count: '3', featured_max_slots: '3' }).featured_max_slots).toMatch(
      /at least one organic result/,
    );
    expect(
      parseSettingsForm({ ...VALID, results_count: '3', featured_max_slots: '0' }).success,
    ).toBe(true);
  });

  it('keeps the minimum score between 0 and 1', () => {
    expect(errorsFor({ featured_min_score: '1.2' }).featured_min_score).toBe(
      'The Featured minimum score must be from 0 to 1.',
    );
    expect(errorsFor({ featured_min_score: '-0.1' }).featured_min_score).toMatch(/from 0 to 1/);
    expect(parseSettingsForm({ ...VALID, featured_min_score: '0' }).success).toBe(true);
  });

  it('keeps the city penalty a multiplier from 0.1 to 1, never an exclusion', () => {
    expect(errorsFor({ city_penalty: '0' }).city_penalty).toBe(
      'The city penalty must be from 0.1 to 1.',
    );
    expect(errorsFor({ city_penalty: '1.5' }).city_penalty).toMatch(/from 0.1 to 1/);
  });

  it('refuses text, an empty required field and a bad cap', () => {
    expect(errorsFor({ city_penalty: 'half' }).city_penalty).toBe(
      'The city penalty must be a number.',
    );
    expect(errorsFor({ results_count: '' }).results_count).toBe('Enter the results count.');
    expect(errorsFor({ cap_per_cause: '0' }).cap_per_cause).toMatch(/empty for no cap/);
    expect(errorsFor({ cap_per_cause: '2.5' }).cap_per_cause).toMatch(/whole number/);
  });

  const MATCH_ROWS = [
    { key: 'match.results_count', value: 3 },
    { key: 'match.featured_max_slots', value: 2 },
    { key: 'match.featured_min_score', value: 0.3 },
    { key: 'match.city_penalty', value: 0.5 },
  ];
  const VALUES = {
    results_count: 3,
    featured_max_slots: 2,
    featured_min_score: 0.3,
    city_penalty: 0.5,
  };

  it('upserts the four match rows under their SPEC 4 keys and removes the cap row for no cap', () => {
    // settings.value is jsonb not null and PostgREST sends a JSON null as SQL NULL, so no cap is
    // the absence of the row, which every reader treats as no cap.
    expect(settingsWrites({ ...VALUES, cap_per_cause: null })).toEqual({
      upsert: MATCH_ROWS,
      remove: ['featured.cap_per_cause'],
    });
  });

  it('upserts the cap with the match rows when there is one', () => {
    expect(settingsWrites({ ...VALUES, cap_per_cause: 4 })).toEqual({
      upsert: [...MATCH_ROWS, { key: 'featured.cap_per_cause', value: 4 }],
      remove: [],
    });
  });
});

describe('settingsFromRows', () => {
  it('reads stored values, numbers or numeric strings', () => {
    expect(
      settingsFromRows([
        { key: 'match.results_count', value: 5 },
        { key: 'match.featured_max_slots', value: '1' },
        { key: 'match.featured_min_score', value: 0.25 },
        { key: 'match.city_penalty', value: 0.75 },
        { key: 'featured.cap_per_cause', value: 3 },
      ]),
    ).toEqual({
      results_count: 5,
      featured_max_slots: 1,
      featured_min_score: 0.25,
      city_penalty: 0.75,
      cap_per_cause: 3,
    });
  });

  it('falls back to the defaults and keeps a null cap', () => {
    expect(
      settingsFromRows([
        { key: 'match.results_count', value: 'three' },
        { key: 'featured.cap_per_cause', value: null },
      ]),
    ).toEqual({ ...DEFAULT_MATCH_SETTINGS, cap_per_cause: null });
  });
});
