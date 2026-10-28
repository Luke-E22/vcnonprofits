import { describe, expect, it } from 'vitest';
import { CITY_OPTIONS } from '@/data/cities';
import {
  cityOptionId,
  isQuestionVisible,
  QUESTION_BANK,
  QUESTION_BANK_VERSION,
  questionById,
  selectedOption,
  visibleQuestions,
} from './questions';
import { isDimensionKey } from './types';

const EM_DASH = String.fromCharCode(8212);
const EXCLAMATION = String.fromCharCode(33);

const PROMPTS = [
  'Where should your giving land?',
  'Which city?',
  'What kind of change do you want to see first?',
  'Who do you most want to help?',
  'Pick the one you would rather make happen.',
  'How do you like to give?',
  'What size of organization suits you?',
  'What should an organization show you?',
  'How involved do you want to be?',
  'Which headline would you rather read?',
  'What worries you most about the county right now?',
  'How soon do you want to see the result?',
];

describe('question bank', () => {
  it('is version 1 with twelve questions q1 to q12 and the SPEC 6.5 prompts', () => {
    expect(QUESTION_BANK_VERSION).toBe(1);
    expect(QUESTION_BANK).toHaveLength(12);
    expect(QUESTION_BANK.map((q) => q.id)).toEqual(PROMPTS.map((_, i) => `q${i + 1}`));
    expect(QUESTION_BANK.map((q) => q.prompt)).toEqual(PROMPTS);
  });

  it('every question except q2 has 3 to 5 options', () => {
    for (const question of QUESTION_BANK) {
      if (question.id === 'q2') continue;
      expect(question.kind).toBe('radio');
      expect(question.options.length).toBeGreaterThanOrEqual(3);
      expect(question.options.length).toBeLessThanOrEqual(5);
    }
  });

  it('q2 is a city select built from CITY_OPTIONS and shows only after "My city"', () => {
    const q2 = questionById('q2');
    expect(q2?.kind).toBe('city-select');
    expect(q2?.showIf).toEqual({ q1: 'my_city' });
    expect(q2?.options.map((o) => o.label)).toEqual([...CITY_OPTIONS]);
    expect(q2?.options.map((o) => o.cityOption)).toEqual([...CITY_OPTIONS]);
    expect(q2?.options.map((o) => o.id)).toEqual(CITY_OPTIONS.map(cityOptionId));
    expect(cityOptionId('Port Hueneme')).toBe('port_hueneme');
    expect(cityOptionId('Unincorporated Ventura County')).toBe('unincorporated_ventura_county');
  });

  it('option ids are snake_case and unique within a question', () => {
    for (const question of QUESTION_BANK) {
      const ids = question.options.map((o) => o.id);
      expect(new Set(ids).size).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(_[a-z0-9]+)*$/);
    }
  });

  it('every option weight key is a valid dimension key with a value in 0..1', () => {
    for (const question of QUESTION_BANK) {
      for (const option of question.options) {
        for (const [key, weight] of Object.entries(option.weights)) {
          expect(isDimensionKey(key), `${question.id}/${option.id}: ${key}`).toBe(true);
          expect(weight).toBeGreaterThanOrEqual(0);
          expect(weight).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('carries the city flag and the countywide bonus where SPEC 6.5 says so', () => {
    const q1 = questionById('q1');
    expect(q1?.options.find((o) => o.id === 'my_city')?.city).toBe(true);
    expect(q1?.options.find((o) => o.id === 'across_county')?.countywideBonus).toBe(0.2);
    const q8 = questionById('q8');
    expect(q8?.options.find((o) => o.id === 'county_plan')?.countywideBonus).toBe(0.2);
    const bonuses = QUESTION_BANK.flatMap((q) => q.options.filter((o) => o.countywideBonus));
    expect(bonuses).toHaveLength(2);
    const cityFlags = QUESTION_BANK.flatMap((q) => q.options.filter((o) => o.city));
    expect(cityFlags).toHaveLength(1);
  });

  it('prompts and labels carry no em dash or exclamation mark', () => {
    const text = QUESTION_BANK.flatMap((q) => [q.prompt, ...q.options.map((o) => o.label)]).join(
      '\n',
    );
    expect(text).not.toContain(EM_DASH);
    expect(text).not.toContain(EXCLAMATION);
  });
});

describe('visibility', () => {
  it('q2 is visible only when q1 is my_city', () => {
    const q2 = questionById('q2');
    if (!q2) throw new Error('q2 missing');
    expect(isQuestionVisible(q2, {})).toBe(false);
    expect(isQuestionVisible(q2, { q1: 'across_county' })).toBe(false);
    expect(isQuestionVisible(q2, { q1: 'my_city' })).toBe(true);
  });

  it('visibleQuestions drops q2 unless q1 is my_city', () => {
    expect(visibleQuestions({}).map((q) => q.id)).not.toContain('q2');
    expect(visibleQuestions({}).length).toBe(11);
    expect(visibleQuestions({ q1: 'my_city' }).map((q) => q.id)).toContain('q2');
    expect(visibleQuestions({ q1: 'my_city' }).length).toBe(12);
  });

  it('questionById and selectedOption', () => {
    expect(questionById('q13')).toBeUndefined();
    const q6 = questionById('q6');
    if (!q6) throw new Error('q6 missing');
    expect(selectedOption(q6, { q6: 'time' })?.id).toBe('time');
    expect(selectedOption(q6, { q6: 'nope' })).toBeUndefined();
    expect(selectedOption(q6, {})).toBeUndefined();
  });
});
