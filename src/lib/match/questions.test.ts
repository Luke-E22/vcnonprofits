import { describe, expect, it } from 'vitest';
import { CITY_OPTIONS } from '@/data/cities';
import {
  answerIssues,
  CITY_QUESTION_ID,
  cityOptionId,
  isQuestionVisible,
  OUTSIDE_COUNTY_OPTION_ID,
  QUESTION_BANK,
  QUESTION_BANK_VERSION,
  questionById,
  selectedOption,
  visibleQuestions,
} from './questions';
import { isDimensionKey, type Answers } from './types';

const EM_DASH = String.fromCharCode(8212);
const EXCLAMATION = String.fromCharCode(33);

/** Bank order since version 2: the city question (q2) first, then q1, then q3 to q12. */
const ORDER = ['q2', 'q1', 'q3', 'q4', 'q5', 'q6', 'q7', 'q8', 'q9', 'q10', 'q11', 'q12'];

const PROMPTS = [
  'Which city are you in?',
  'Where should your giving land?',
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
  it('is version 2 with twelve questions, the city question first, and the SPEC 6.5 prompts', () => {
    expect(QUESTION_BANK_VERSION).toBe(2);
    expect(QUESTION_BANK).toHaveLength(12);
    expect(QUESTION_BANK.map((q) => q.id)).toEqual(ORDER);
    expect(QUESTION_BANK[0]?.id).toBe(CITY_QUESTION_ID);
    expect(QUESTION_BANK.map((q) => q.prompt)).toEqual(PROMPTS);
  });

  it('keeps q1 and its option ids and weights; only the my_city label changed', () => {
    const q1 = questionById('q1');
    expect(q1?.kind).toBe('radio');
    expect(q1?.showIf).toBeUndefined();
    expect(q1?.options).toEqual([
      { id: 'my_city', label: 'Near where I live', weights: {}, city: true },
      { id: 'across_county', label: 'Across the county', weights: {}, countywideBonus: 0.2 },
      {
        id: 'greatest_need',
        label: 'Wherever the need is greatest',
        weights: { 'horizon.relief': 0.5 },
      },
      { id: 'not_sure', label: 'Not sure yet', weights: {} },
    ]);
  });

  it('every question except q2 has 3 to 5 options', () => {
    for (const question of QUESTION_BANK) {
      if (question.id === 'q2') continue;
      expect(question.kind).toBe('radio');
      expect(question.options.length).toBeGreaterThanOrEqual(3);
      expect(question.options.length).toBeLessThanOrEqual(5);
    }
  });

  it('q2 is a city select of CITY_OPTIONS in order, then Outside the county, with no showIf', () => {
    const q2 = questionById('q2');
    expect(q2?.kind).toBe('city-select');
    expect(q2?.showIf).toBeUndefined();
    expect(q2?.options.map((o) => o.label)).toEqual([...CITY_OPTIONS, 'Outside the county']);
    expect(q2?.options.map((o) => o.cityOption)).toEqual([...CITY_OPTIONS, undefined]);
    expect(q2?.options.map((o) => o.id)).toEqual([
      ...CITY_OPTIONS.map(cityOptionId),
      OUTSIDE_COUNTY_OPTION_ID,
    ]);
    expect(OUTSIDE_COUNTY_OPTION_ID).toBe('outside_county');
    for (const option of q2?.options ?? []) expect(option.weights).toEqual({});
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
  it('q2 is visible whatever q1 says, and before q1 is answered', () => {
    const q2 = questionById('q2');
    if (!q2) throw new Error('q2 missing');
    expect(isQuestionVisible(q2, {})).toBe(true);
    expect(isQuestionVisible(q2, { q1: 'across_county' })).toBe(true);
    expect(isQuestionVisible(q2, { q1: 'my_city' })).toBe(true);
  });

  it('visibleQuestions is all twelve, in bank order, for any answers', () => {
    const sets: Answers[] = [{}, { q1: 'my_city' }, { q1: 'not_sure', q2: 'outside_county' }];
    for (const answers of sets) {
      expect(visibleQuestions(answers).map((q) => q.id)).toEqual(ORDER);
    }
  });

  it('still honors a showIf, as version 1 used for q2', () => {
    const conditional = { ...QUESTION_BANK[0], showIf: { q1: 'my_city' } };
    expect(isQuestionVisible(conditional, { q1: 'not_sure' })).toBe(false);
    expect(isQuestionVisible(conditional, { q1: 'my_city' })).toBe(true);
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

describe('answerIssues', () => {
  const COMPLETE: Answers = {
    q2: 'outside_county',
    q1: 'across_county',
    q3: 'place',
    q4: 'whole_community',
    q5: 'trail_reopens',
    q6: 'time',
    q7: 'no_preference',
    q8: 'just_the_work',
    q9: 'updates',
    q10: 'river_cleanup',
    q11: 'losing_open_space',
    q12: 'both',
  };

  function without(answers: Answers, id: string): Answers {
    const copy = { ...answers };
    delete copy[id];
    return copy;
  }

  it('accepts a complete answer set with a city or Outside the county, whatever q1 says', () => {
    expect(answerIssues(COMPLETE)).toEqual([]);
    expect(answerIssues({ ...COMPLETE, q1: 'my_city' })).toEqual([]);
    expect(answerIssues({ ...COMPLETE, q2: 'ojai' })).toEqual([]);
    expect(answerIssues({ ...COMPLETE, q1: 'my_city', q2: 'port_hueneme' })).toEqual([]);
  });

  it('requires the city question for every donor', () => {
    const withoutCity = without(COMPLETE, 'q2');
    expect(answerIssues(withoutCity)).toEqual([{ id: 'q2', message: 'q2 is not answered.' }]);
    expect(answerIssues({ ...withoutCity, q1: 'my_city' })).toEqual([
      { id: 'q2', message: 'q2 is not answered.' },
    ]);
  });

  it('names unknown questions and options and every question left out, in plain words', () => {
    const withoutSize = without(COMPLETE, 'q7');
    expect(answerIssues({ ...withoutSize, q2: 'malibu', q13: 'x' })).toEqual([
      { id: 'q2', message: 'q2 has no option malibu.' },
      { id: 'q13', message: 'q13 is not a question in the bank.' },
      { id: 'q7', message: 'q7 is not answered.' },
    ]);
  });
});
