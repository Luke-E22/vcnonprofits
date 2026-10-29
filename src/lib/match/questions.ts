// The Donor Match question bank: the twelve questions of SPEC 6.5 with the weights each option adds
// to the donor vector. Versioned so saved answers can be re-scored if the bank changes.
//
// Version 2 (Luke, October 28, 2026) asks every donor their city first. The city question keeps
// its id q2, moves to the front, loses its showIf and gains "Outside the county"; q1's "My city"
// reads "Near where I live". Scoring is unchanged: the donor has a city only when q1 is my_city and
// q2 names a county option. Version 1 asked q2 second and only after my_city, so a version 1
// answer set (with or without q2) builds the same donor profile under this bank.

import { CITY_OPTIONS, type CityOption } from '@/data/cities';
import type { Answers, MatchVector } from './types';

export const QUESTION_BANK_VERSION = 2;

/** The city question's id, kept from version 1 so saved answers still read. */
export const CITY_QUESTION_ID = 'q2';

/** The city question's last option, for donors who live outside Ventura County. It names no city. */
export const OUTSIDE_COUNTY_OPTION_ID = 'outside_county';

export type QuestionKind = 'radio' | 'city-select';

export interface QuestionOption {
  /** Stable snake_case id, stored in quiz_results.answers. */
  id: string;
  label: string;
  /** Weights added to the donor vector when this option is chosen. */
  weights: Partial<MatchVector>;
  /** True on the option that sets the donor's city from the city question (q1 my_city). */
  city?: true;
  /** Added to the donor's countywide bonus (SPEC 6.6). */
  countywideBonus?: number;
  /** On city-select options only: the city the option stands for. Outside the county has none. */
  cityOption?: CityOption;
}

export interface Question {
  id: string;
  prompt: string;
  kind: QuestionKind;
  options: readonly QuestionOption[];
  /**
   * The question shows only when every listed question has the listed answer. No question in
   * version 2 has one; version 1's city question did ({ q1: 'my_city' }).
   */
  showIf?: Readonly<Record<string, string>>;
}

/** "Port Hueneme" becomes "port_hueneme". */
export function cityOptionId(city: CityOption): string {
  return city
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** The county's cities in CITY_OPTIONS order, then Outside the county. */
const CITY_SELECT_OPTIONS: readonly QuestionOption[] = [
  ...CITY_OPTIONS.map((city) => ({
    id: cityOptionId(city),
    label: city,
    weights: {},
    cityOption: city,
  })),
  { id: OUTSIDE_COUNTY_OPTION_ID, label: 'Outside the county', weights: {} },
];

export const QUESTION_BANK: readonly Question[] = [
  {
    id: CITY_QUESTION_ID,
    prompt: 'Which city are you in?',
    kind: 'city-select',
    options: CITY_SELECT_OPTIONS,
  },
  {
    id: 'q1',
    prompt: 'Where should your giving land?',
    kind: 'radio',
    options: [
      { id: 'my_city', label: 'Near where I live', weights: {}, city: true },
      { id: 'across_county', label: 'Across the county', weights: {}, countywideBonus: 0.2 },
      {
        id: 'greatest_need',
        label: 'Wherever the need is greatest',
        weights: { 'horizon.relief': 0.5 },
      },
      { id: 'not_sure', label: 'Not sure yet', weights: {} },
    ],
  },
  {
    id: 'q3',
    prompt: 'What kind of change do you want to see first?',
    kind: 'radio',
    options: [
      {
        id: 'immediate_help',
        label: 'Immediate help: food, shelter, crisis',
        weights: { 'cause.basic_needs': 1, 'cause.health': 0.4, 'horizon.relief': 1 },
      },
      {
        id: 'opportunity',
        label: 'Opportunity: education, jobs, skills',
        weights: { 'cause.education': 0.8, 'cause.economic_opportunity': 1, 'horizon.build': 1 },
      },
      {
        id: 'culture',
        label: 'Culture: arts, music, heritage',
        weights: { 'cause.arts_culture': 1, 'cause.education': 0.3, 'horizon.build': 0.7 },
      },
      {
        id: 'place',
        label: 'Place: land, water, animals, parks',
        weights: { 'cause.environment': 1, 'cause.animals': 0.6, 'horizon.build': 0.7 },
      },
    ],
  },
  {
    id: 'q4',
    prompt: 'Who do you most want to help?',
    kind: 'radio',
    options: [
      {
        id: 'children_teens',
        label: 'Children and teens',
        weights: { 'beneficiary.children': 1, 'cause.youth': 0.8, 'cause.education': 0.5 },
      },
      {
        id: 'adults_families',
        label: 'Working adults and families',
        weights: {
          'beneficiary.adults_families': 1,
          'cause.economic_opportunity': 0.5,
          'cause.basic_needs': 0.4,
        },
      },
      {
        id: 'seniors',
        label: 'Seniors',
        weights: { 'cause.seniors': 1, 'beneficiary.seniors': 1, 'cause.health': 0.4 },
      },
      {
        id: 'whole_community',
        label: 'The whole community',
        weights: {
          'beneficiary.community': 1,
          'cause.community_civic': 0.5,
          'cause.arts_culture': 0.3,
        },
      },
    ],
  },
  {
    id: 'q5',
    prompt: 'Pick the one you would rather make happen.',
    kind: 'radio',
    options: [
      {
        id: 'kid_learns_instrument',
        label: 'A kid in Oxnard learns an instrument',
        weights: { 'cause.arts_culture': 0.9, 'cause.youth': 0.6, 'beneficiary.children': 0.6 },
      },
      {
        id: 'founder_keeps_jobs',
        label: 'A founder keeps their company and its jobs in the county',
        weights: { 'cause.economic_opportunity': 1, 'horizon.build': 0.5 },
      },
      {
        id: 'family_groceries',
        label: 'A family gets a month of groceries',
        weights: { 'cause.basic_needs': 1, 'horizon.relief': 0.6 },
      },
      {
        id: 'trail_reopens',
        label: 'A trail reopens after a storm',
        weights: { 'cause.environment': 1 },
      },
      {
        id: 'senior_ride',
        label: 'A senior gets a ride to the doctor',
        weights: { 'cause.seniors': 0.9, 'cause.health': 0.5, 'horizon.relief': 0.4 },
      },
    ],
  },
  {
    id: 'q6',
    prompt: 'How do you like to give?',
    kind: 'radio',
    options: [
      { id: 'money', label: 'Money', weights: { 'giving.money': 1 } },
      { id: 'time', label: 'Time', weights: { 'giving.time': 1 } },
      { id: 'both', label: 'Both', weights: { 'giving.money': 0.7, 'giving.time': 0.7 } },
      {
        id: 'events',
        label: 'Showing up to events',
        weights: { 'giving.events': 1, 'cause.arts_culture': 0.3 },
      },
    ],
  },
  {
    id: 'q7',
    prompt: 'What size of organization suits you?',
    kind: 'radio',
    options: [
      {
        id: 'small',
        label: 'Small, where my gift is a big share of the budget',
        weights: { 'size.small': 1 },
      },
      {
        id: 'established',
        label: 'Established, with a track record',
        weights: { 'size.established': 1 },
      },
      {
        id: 'no_preference',
        label: 'No preference',
        weights: { 'size.small': 0.5, 'size.established': 0.5 },
      },
    ],
  },
  {
    id: 'q8',
    prompt: 'What should an organization show you?',
    kind: 'radio',
    options: [
      {
        id: 'numbers_outcomes',
        label: 'Numbers and outcomes',
        weights: {
          'horizon.build': 0.4,
          'cause.economic_opportunity': 0.2,
          'cause.education': 0.2,
        },
      },
      {
        id: 'people_stories',
        label: 'People and stories',
        weights: { 'horizon.relief': 0.3, 'cause.basic_needs': 0.2, 'cause.youth': 0.2 },
      },
      {
        id: 'county_plan',
        label: 'A plan for the whole county',
        weights: { 'cause.community_civic': 0.6 },
        countywideBonus: 0.2,
      },
      { id: 'just_the_work', label: 'Just do the work', weights: {} },
    ],
  },
  {
    id: 'q9',
    prompt: 'How involved do you want to be?',
    kind: 'radio',
    options: [
      { id: 'give_and_go', label: 'Give and go', weights: { 'giving.money': 0.5 } },
      { id: 'updates', label: 'Updates a few times a year', weights: {} },
      {
        id: 'volunteer_events',
        label: 'Volunteer or attend events',
        weights: { 'giving.time': 0.7, 'giving.events': 0.7 },
      },
      {
        id: 'board_committee',
        label: 'Serve on a board or committee',
        weights: { 'giving.time': 0.8, 'cause.community_civic': 0.4, 'size.established': 0.3 },
      },
    ],
  },
  {
    id: 'q10',
    prompt: 'Which headline would you rather read?',
    kind: 'radio',
    options: [
      {
        id: 'youth_orchestra',
        label: '"Youth orchestra fills the Oxnard Performing Arts Center"',
        weights: { 'cause.arts_culture': 1, 'cause.youth': 0.6, 'giving.events': 0.4 },
      },
      {
        id: 'startups_graduate',
        label: '"Twelve startups graduate, forty jobs stay in Ventura County"',
        weights: { 'cause.economic_opportunity': 1, 'horizon.build': 0.5 },
      },
      {
        id: 'shelter_beds',
        label: '"Shelter adds fifty beds before winter"',
        weights: { 'cause.basic_needs': 1, 'horizon.relief': 0.8 },
      },
      {
        id: 'river_cleanup',
        label: '"River cleanup draws four hundred volunteers"',
        weights: { 'cause.environment': 1, 'giving.time': 0.5 },
      },
      {
        id: 'free_clinic',
        label: '"Free clinic adds Saturday hours"',
        weights: { 'cause.health': 1, 'horizon.relief': 0.5 },
      },
    ],
  },
  {
    id: 'q11',
    prompt: 'What worries you most about the county right now?',
    kind: 'radio',
    options: [
      {
        id: 'young_people_leave',
        label: 'Young people leave for Los Angeles',
        weights: {
          'cause.economic_opportunity': 0.8,
          'cause.education': 0.4,
          'cause.youth': 0.4,
          'horizon.build': 0.6,
        },
      },
      {
        id: 'not_enough_for_kids',
        label: 'Not enough for kids to do',
        weights: { 'cause.youth': 0.8, 'cause.arts_culture': 0.5, 'beneficiary.children': 0.5 },
      },
      {
        id: 'cost_of_living',
        label: 'Cost of living',
        weights: {
          'cause.basic_needs': 0.8,
          'cause.economic_opportunity': 0.4,
          'horizon.relief': 0.5,
        },
      },
      { id: 'losing_open_space', label: 'Losing open space', weights: { 'cause.environment': 1 } },
      {
        id: 'disconnected',
        label: 'People feel disconnected',
        weights: { 'cause.community_civic': 0.8, 'cause.arts_culture': 0.4, 'giving.events': 0.4 },
      },
    ],
  },
  {
    id: 'q12',
    prompt: 'How soon do you want to see the result?',
    kind: 'radio',
    options: [
      { id: 'this_month', label: 'This month', weights: { 'horizon.relief': 1 } },
      { id: 'over_years', label: 'Over years', weights: { 'horizon.build': 1 } },
      { id: 'both', label: 'Both', weights: { 'horizon.relief': 0.5, 'horizon.build': 0.5 } },
    ],
  },
];

const QUESTIONS_BY_ID: ReadonlyMap<string, Question> = new Map(QUESTION_BANK.map((q) => [q.id, q]));

export function questionById(id: string): Question | undefined {
  return QUESTIONS_BY_ID.get(id);
}

/**
 * A question shows when it has no showIf, or every showIf answer matches (SPEC 5.2). Every
 * question in version 2 of the bank shows, whatever the answers.
 */
export function isQuestionVisible(question: Question, answers: Answers): boolean {
  if (!question.showIf) return true;
  return Object.entries(question.showIf).every(([qid, oid]) => answers[qid] === oid);
}

/** The questions to show for a set of answers, in bank order. */
export function visibleQuestions(
  answers: Answers,
  bank: readonly Question[] = QUESTION_BANK,
): Question[] {
  return bank.filter((question) => isQuestionVisible(question, answers));
}

/** The option a donor chose for a question, or undefined when unanswered or the id is unknown. */
export function selectedOption(question: Question, answers: Answers): QuestionOption | undefined {
  const answer = answers[question.id];
  if (answer === undefined) return undefined;
  return question.options.find((option) => option.id === answer);
}

export interface AnswerIssue {
  id: string;
  message: string;
}

/**
 * What is wrong with an answer set the quiz sends, as plain sentences; empty when it is complete.
 * Every visible question (all twelve, the city question included) is answered with one of its
 * own option ids, and nothing else is sent. POST /api/match and the admin preview of a pasted
 * answer set both apply it. Saved results are never checked against it, so a version 1 result
 * without q2 still renders.
 */
export function answerIssues(
  answers: Readonly<Answers>,
  bank: readonly Question[] = QUESTION_BANK,
): AnswerIssue[] {
  const byId = new Map(bank.map((question) => [question.id, question]));
  const issues: AnswerIssue[] = [];
  for (const [questionId, optionId] of Object.entries(answers)) {
    const question = byId.get(questionId);
    if (!question) {
      issues.push({ id: questionId, message: `${questionId} is not a question in the bank.` });
      continue;
    }
    if (!isQuestionVisible(question, answers)) {
      issues.push({ id: questionId, message: `${questionId} does not apply to these answers.` });
      continue;
    }
    if (!question.options.some((option) => option.id === optionId)) {
      issues.push({ id: questionId, message: `${questionId} has no option ${optionId}.` });
    }
  }
  for (const question of bank) {
    if (isQuestionVisible(question, answers) && !Object.hasOwn(answers, question.id)) {
      issues.push({ id: question.id, message: `${question.id} is not answered.` });
    }
  }
  return issues;
}
