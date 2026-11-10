import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

import { DESCRIPTION_MAX, MISSION_MAX } from '@/app/dashboard/_lib/schemas';
import { Markdown } from '@/components/content/Markdown';

import {
  FILED_DESCRIPTION_MAX,
  FILED_MISSION_MAX,
  composeProfileText,
  filingSourceLabel,
} from './compose-profile';
import type { FiledReturn } from './types';

const ORG = 'Sunrise Helpers';
const ELLIPSIS = '\u2026';
const JOINER = '\u2060';
const HEADING = 'Programs reported to the IRS:';

const MISSION = 'To provide meals and shelter to neighbors across Ventura County.';
const ACTIVITY = 'We run a pantry and a shelter for neighbors across the county.';

function filed(overrides: Partial<FiledReturn> = {}): FiledReturn {
  return {
    ein: '123456789',
    form: '990',
    taxYear: 2024,
    taxPeriod: '202412',
    objectId: '202400000000000000',
    missionText: null,
    activityText: null,
    programTexts: [],
    filerName: null,
    scheduleO: [],
    websiteText: null,
    ...overrides,
  };
}

function compose(overrides: Partial<FiledReturn> = {}) {
  return composeProfileText(filed(overrides), ORG);
}

function words(count: number): string {
  return Array.from({ length: count }, (_, index) => `word${index}`).join(' ');
}

describe('limits', () => {
  it('match what a member can save', () => {
    expect(FILED_MISSION_MAX).toBe(MISSION_MAX);
    expect(FILED_DESCRIPTION_MAX).toBe(DESCRIPTION_MAX);
  });
});

describe('filingSourceLabel', () => {
  it('names the form and the year', () => {
    expect(filingSourceLabel('990', 2024)).toBe('Form 990, tax year 2024');
    expect(filingSourceLabel('990-EZ', 2023)).toBe('Form 990-EZ, tax year 2023');
    expect(filingSourceLabel('990-PF', 2022)).toBe('Form 990-PF, tax year 2022');
    expect(filingSourceLabel('990-N', 2021)).toBe('Form 990-N, tax year 2021');
  });

  it('is null without a tax year the database would accept', () => {
    expect(filingSourceLabel('990', null)).toBeNull();
    expect(filingSourceLabel('990', 202)).toBeNull();
    expect(filingSourceLabel('990', 20245)).toBeNull();
    expect(filingSourceLabel('990', Number.NaN)).toBeNull();
  });
});

describe('mission', () => {
  it('prefers Part III line 1 on a 990, then Part I line 1', () => {
    expect(compose({ missionText: MISSION, activityText: ACTIVITY }).mission).toBe(MISSION);
    expect(compose({ missionText: 'N/A', activityText: ACTIVITY }).mission).toBe(ACTIVITY);
  });

  it('uses only the exempt purpose on a 990-EZ', () => {
    expect(compose({ form: '990-EZ', missionText: MISSION }).mission).toBe(MISSION);
    expect(
      compose({ form: '990-EZ', missionText: 'None', activityText: ACTIVITY }).mission,
    ).toBeNull();
  });

  it('is null when nothing usable was filed', () => {
    expect(compose({ missionText: 'SEE SCHEDULE O', activityText: 'NONE' }).mission).toBeNull();
    expect(compose().mission).toBeNull();
  });

  it('is cleaned', () => {
    expect(
      compose({ missionText: 'TO FEED THE THE HUNGRY IN OXNARD AND OJAI EVERY SINGLE DAY.' })
        .mission,
    ).toBe('To feed the hungry in Oxnard and Ojai every single day.');
  });

  it('gives a 990-PF no mission and no description', () => {
    const result = composeProfileText(
      filed({
        form: '990-PF',
        missionText: MISSION,
        programTexts: ['Grants to local schools here'],
      }),
      ORG,
    );
    expect(result).toEqual({
      mission: null,
      description: null,
      programs: [],
      sourceLabel: 'Form 990-PF, tax year 2024',
    });
  });

  it('labels the source, or does not without a year', () => {
    expect(compose({ missionText: MISSION }).sourceLabel).toBe('Form 990, tax year 2024');
    expect(compose({ missionText: MISSION, taxYear: null }).sourceLabel).toBeNull();
  });
});

describe('Schedule O', () => {
  const answer = 'We shelter families and teach job skills across all of Ventura County.';

  it.each([
    ['FORM 990, PART III, LINE 1:'],
    ['FORM 990, PART I, LINE 1:'],
    ['Part I Line 1'],
    ['Part III, Line 1'],
    ["Form 990, Part III, Line 1, Organization's Mission"],
    ["FORM 990 - ORGANIZATION'S MISSION"],
    ['Pt III Ln 1'],
  ])('resolves a 990 pointer from "%s"', (ref) => {
    expect(
      compose({ missionText: 'SEE SCHEDULE O', scheduleO: [{ ref, text: answer }] }).mission,
    ).toBe(answer);
  });

  it.each([
    ['FORM 990, PART I, LINE 16'],
    ['Pt III, Line 31'],
    ['FORM 990, PART XII, LINE 1:'],
    ['FORM 990, PART III, LINES 4A-4B:'],
    ['Part VI, Line 1'],
  ])('ignores a 990 entry for "%s"', (ref) => {
    expect(
      compose({ missionText: 'SEE SCHEDULE O', scheduleO: [{ ref, text: answer }] }).mission,
    ).toBeNull();
  });

  it.each([
    ['Part III response or note to any other line in Part III'],
    ['Pt III, Line 31'],
    ['Other program services Part III line 31'],
    ['PART III PRIMARY PURPOSE'],
    ['Exempt purpose'],
  ])('resolves a 990-EZ pointer from "%s"', (ref) => {
    expect(
      compose({ form: '990-EZ', missionText: 'See Sch O', scheduleO: [{ ref, text: answer }] })
        .mission,
    ).toBe(answer);
  });

  it('ignores other 990-EZ entries', () => {
    expect(
      compose({
        form: '990-EZ',
        missionText: 'See Sch O',
        scheduleO: [{ ref: 'Description of other expenses Part I line 16', text: answer }],
      }).mission,
    ).toBeNull();
  });

  it('takes the mission line first and skips unusable answers', () => {
    expect(
      compose({
        missionText: 'SEE SCHEDULE O',
        scheduleO: [
          {
            ref: 'FORM 990, PART I, LINE 1:',
            text: 'We are here for our patients and each other.',
          },
          { ref: 'FORM 990, PART III, LINE 1:', text: answer },
        ],
      }).mission,
    ).toBe(answer);
    expect(
      compose({
        missionText: 'SEE SCHEDULE O',
        scheduleO: [
          { ref: 'FORM 990, PART III, LINE 1:', text: 'See Part III' },
          { ref: 'FORM 990, PART I, LINE 1:', text: answer },
        ],
      }).mission,
    ).toBe(answer);
  });

  it('falls back to the next candidate', () => {
    expect(compose({ missionText: 'SEE SCHEDULE O', activityText: ACTIVITY }).mission).toBe(
      ACTIVITY,
    );
  });

  it.each([
    ['FORM 990, PART1, LINE 1 WE RUN THE ART STUDIO FOR ALL AGES IN OJAI.'],
    ['| Explanation:| We run the art studio for all ages in Ojai.'],
    [
      'Form 990-EZ, Part III - Organizations Primary Exempt Purpose We run the art studio for all ages in Ojai.',
    ],
    ['PART III, PRIMARY EXEMPT PURPOSE - WE RUN THE ART STUDIO FOR ALL AGES IN OJAI.'],
    ['PRIMARY EXPEMPT PURPOSE AND PROGRAM: WE RUN THE ART STUDIO FOR ALL AGES IN OJAI.'],
    ['Part III Program Service Accomplishments - We run the art studio for all ages in Ojai.'],
  ])('strips the form label from "%s"', (text) => {
    expect(
      compose({
        missionText: 'SEE SCHEDULE O',
        scheduleO: [{ ref: 'FORM 990, PART I, LINE 1', text }],
      }).mission?.toLowerCase(),
    ).toBe('we run the art studio for all ages in ojai.');
  });

  it.each([
    [
      'PARTICIPANTS RECEIVE FREE MEALS AND TUTORING EVERY WEEK AT OUR CENTER.',
      'Participants receive free meals and tutoring every week at our center.',
    ],
    [
      'Participation in our youth orchestra is free for every child in Oxnard.',
      'Participation in our youth orchestra is free for every child in Oxnard.',
    ],
    [
      'Particularly vulnerable families receive rent help and groceries each month.',
      'Particularly vulnerable families receive rent help and groceries each month.',
    ],
    [
      'Part I, line 1: Particularly vulnerable families receive rent help.',
      'Particularly vulnerable families receive rent help.',
    ],
  ])('keeps the first word of "%s" whole', (text, expected) => {
    expect(
      compose({
        missionText: 'SEE SCHEDULE O',
        scheduleO: [{ ref: 'FORM 990, PART III, LINE 1', text }],
      }).mission,
    ).toBe(expected);
  });

  it.each([
    ['The mission of the organization is described in Schedule O.'],
    ["The organization's program service accomplishments are described on Schedule O."],
    ['Information about our mission can be found on Schedule O of this return.'],
    ['FOR A DESCRIPTION OF THE MISSION SEE SCHEDULE O'],
  ])('reads Schedule O when the line only says "%s"', (missionText) => {
    expect(
      compose({ missionText, scheduleO: [{ ref: 'Form 990, Part III, Line 1', text: answer }] })
        .mission,
    ).toBe(answer);
    expect(compose({ missionText }).mission).toBeNull();
  });

  it('stops at a note for another line', () => {
    expect(
      compose({
        form: '990-EZ',
        missionText: 'SEE SCH O',
        scheduleO: [
          {
            ref: 'Part III response or note to any other line in Part III',
            text: 'WE RAISE FUNDS FOR CHILDRENS CHARITIES. PART III - LINE 28 FUNDS ARE PAID DIRECTLY.',
          },
        ],
      }).mission,
    ).toBe('We raise funds for childrens charities.');
  });

  it('keeps a real statement that also points to Schedule O for more', () => {
    const own = 'We shelter families and teach job skills in every city of the county.';
    expect(
      compose({
        missionText: `${own} SEE SCHEDULE O FOR ADDITIONAL DETAILS.`,
        scheduleO: [{ ref: 'Part I Line 1', text: 'Science is limitless in its potential.' }],
      }).mission,
    ).toBe(own);
  });

  it('prefers Schedule O when the line was cut short or is only a phrase', () => {
    const whole =
      'To provide opportunities for preschool children; and to foster community interest in childcare.';
    expect(
      compose({
        missionText: 'To provide opportunities for preschool children; (continued on Schedule O)',
        scheduleO: [{ ref: 'Form 990, Part III, Line 1', text: whole }],
      }).mission,
    ).toBe(whole);
    expect(
      compose({
        missionText: 'TO FEED FAMILIES. SEE SCHEDULE O',
        scheduleO: [{ ref: 'Form 990, Part III, Line 1', text: answer }],
      }).mission,
    ).toBe(answer);
  });

  it('keeps the rest of a line split around a pointer', () => {
    expect(
      compose({
        missionText:
          'WE SERVE PEOPLE WITH CARE AND KINDNESS,(CONTINUED ON SCHEDULE O)ENABLING THEM TO LIFT THEMSELVES OUT OF POVERTY.',
      }).mission,
    ).toBe(
      'We serve people with care and kindness, enabling them to lift themselves out of poverty.',
    );
  });
});

describe('short missions', () => {
  const program = 'Our volunteers teach adults to read at two library branches every week.';
  const second = 'We also lend audiobooks to homebound readers in Ojai.';

  it('keeps a usable filed mission and lists every program below it', () => {
    const result = compose({
      missionText: 'Adult literacy tutoring',
      programTexts: ['N/A', program, second],
    });
    expect(result.mission).toBe('Adult literacy tutoring');
    expect(result.programs).toEqual([program, second]);
    expect(result.description).toBe(`${HEADING}\n\n- ${program}\n- ${second}`);
  });

  it.each([
    ['Extraordinarily comprehensive multidisciplinary rehabilitation'],
    ['We help all our kids'],
    ['Adult literacy tutoring'],
  ])('never swaps "%s" for a longer program', (phrase) => {
    expect(compose({ missionText: phrase, programTexts: [program] }).mission).toBe(phrase);
    expect(compose({ form: '990-EZ', missionText: phrase, programTexts: [program] }).mission).toBe(
      phrase,
    );
  });

  it('leaves the mission blank when nothing usable was filed, and still lists the programs', () => {
    const result = compose({ missionText: 'N/A', activityText: 'NONE', programTexts: [program] });
    expect(result.mission).toBeNull();
    expect(result.programs).toEqual([program]);
    expect(result.description).toBe(`${HEADING}\n\n- ${program}`);
  });

  it('prefers Part I line 1 to a program when Part III line 1 is unusable', () => {
    expect(
      compose({
        missionText: 'None',
        activityText: 'Adult literacy tutoring',
        programTexts: [program],
      }).mission,
    ).toBe('Adult literacy tutoring');
  });

  it('keeps a program that opens with the mission and says more', () => {
    const fuller = 'Adult literacy tutoring at two library branches every week.';
    const result = compose({ missionText: 'Adult literacy tutoring', programTexts: [fuller] });
    expect(result.mission).toBe('Adult literacy tutoring');
    expect(result.description).toBe(`${HEADING}\n\n- ${fuller}`);
  });

  it('keeps a full statement', () => {
    expect(
      compose({ missionText: MISSION, programTexts: [`${program} ${words(40)}`] }).mission,
    ).toBe(MISSION);
  });
});

describe('missions cut off by the filer', () => {
  it.each([
    ['TO HELP ALCOHOLICS STAY SOBER AND TO HEL', 'To help alcoholics stay sober'],
    ['THE ORGANIZATION MATCHES BUYERS AND SELL', 'The organization matches buyers'],
    ['SUPPORT STUDENTS AND ACADEMIC ENHANCEMEN', 'Support students and academic'],
    [
      'TEACHING KIDS LIFE SKILLS THROUGH THE GAME OF BASK',
      'Teaching kids life skills through the game',
    ],
    [
      'Organization provides a youth football playing experien',
      'Organization provides a youth football playing',
    ],
    [
      'To help the unexpecting and less fortunate around the',
      'To help the unexpecting and less fortunate',
    ],
    [
      'A POSITIVE ENVIRONMENT COUPLED WITH NURTURING AND',
      'A positive environment coupled with nurturing',
    ],
    ['Improve training and interaction between', 'Improve training and interaction'],
  ])('trims "%s" and shows the cut', (missionText, kept) => {
    expect(compose({ missionText }).mission).toBe(`${kept}${ELLIPSIS}`);
  });

  it('applies to Part I line 1 and to a Schedule O answer', () => {
    expect(compose({ missionText: 'N/A', activityText: 'WE RUN A PANTRY AND THE' }).mission).toBe(
      `We run a pantry${ELLIPSIS}`,
    );
    expect(
      compose({
        missionText: 'SEE SCHEDULE O',
        scheduleO: [{ ref: 'Part III, Line 1', text: 'We run a pantry for every family and the' }],
      }).mission,
    ).toBe(`We run a pantry for every family${ELLIPSIS}`);
  });

  it('leaves program lines as filed', () => {
    const line = 'We serve neighbors in every city and';
    expect(compose({ missionText: MISSION, programTexts: [line] }).programs).toEqual([line]);
  });

  it('trims at the 1,000 character field limit, and opens the description the same way', () => {
    const full = `${'word '.repeat(199)}peopl`;
    expect(full).toHaveLength(1000);
    const result = compose({ missionText: full });
    expect(result.mission?.length).toBeLessThanOrEqual(FILED_MISSION_MAX);
    expect(result.mission?.match(/\u2026/g)).toHaveLength(1);
    expect(result.description).toBe(`${'word '.repeat(198)}word${ELLIPSIS}`);
  });

  it('leaves the same text alone one character short of the limit', () => {
    const full = `${'word '.repeat(199)}peop`;
    expect(compose({ missionText: full }).description).toBe(full);
  });

  it.each([
    ['Taxpayer operates youth basketball clubs'],
    ['FOSTER POSITIVE RELATIONS WITH COMMUNITY'],
    ['Provide ongoing training for teachers in Rwanda, Africa'],
    ['Raise and contribute funds to support MATES School'],
    ['CHARITABLE FUND RAISING UNDER SEC501(C)3'],
  ])('leaves a finished last word at a cut length: "%s"', (missionText) => {
    expect(compose({ missionText }).mission?.endsWith(ELLIPSIS)).toBe(false);
  });

  it.each([
    ['We feed the hungry in Oxnard and all of the county.'],
    ['Will you help us feed the hungry and the?'],
    ['We feed the hungry and the homeless...'],
    ['We feed the hungry "and the"'],
    ['To improve the communities we live in'],
    ['Food and shelter for all'],
  ])('never adds an ellipsis to a text that ends cleanly: "%s"', (missionText) => {
    expect(compose({ missionText }).mission).not.toContain(ELLIPSIS);
  });
});

describe('form labels on a mission', () => {
  it('takes the label off a filed mission', () => {
    const missionText = 'Primary exempt purpose: to feed families across Ventura County every week';
    expect(compose({ missionText }).mission).toBe(
      'To feed families across Ventura County every week',
    );
  });

  it('leaves a sentence alone when it only begins with the same words', () => {
    const missionText = 'Part of our work is to feed families across Ventura County every week.';
    expect(compose({ missionText }).mission).toBe(missionText);
  });
});

describe('form labels on program lines', () => {
  it.each([
    [
      'PART III: ORGANIZATIONS PURPOSE: THE MISSION OF OUR GROUP IS TO SHELTER FAMILIES.',
      'The mission of our group is to shelter families.',
    ],
    [
      'Form 990-EZ Part 3 Line 28 Program Service Accomplishment ($4795) The organization painted in public parks.',
      'The organization painted in public parks.',
    ],
    [
      'Part III, Line 4d. WATERWISE SERIES AND WATER BUS TOURS FOR MEMBERS.',
      'Waterwise series and water bus tours for members.',
    ],
    ['PROGRAM SERVICE ACCOMPLISHMENTS: WE RUN A PANTRY IN OJAI.', 'We run a pantry in Ojai.'],
  ])('strips the label from "%s"', (text, expected) => {
    expect(compose({ missionText: MISSION, programTexts: [text] }).programs).toEqual([expected]);
  });

  it.each([
    ['Part 2 of our parenting series runs every spring in Ojai.'],
    ['Participants in our program receive free meals each week.'],
    ['Partners in the valley receive grants for literacy each year.'],
    ['Line 1 of the county food bank serves seniors in Oxnard.'],
    ['Page 3 of the guide lists every pantry in the county.'],
  ])('leaves "%s" as filed', (text) => {
    expect(compose({ missionText: MISSION, programTexts: [text] }).programs).toEqual([text]);
  });

  it.each([
    ['We did not have any programs since this was our first year.'],
    ['THE ECHO SOCIETY HAD NO PROGRAM SERVICE IN 2025.'],
    [
      'ORGANIZATION WAS FORMED IN NOVEMBER 10, 2023. THERE WAS NO ACTIVITY DURING THE REMAINDER OF THE YEAR. NO GRANTS AND NO REVENUE.',
    ],
  ])('treats "%s" as no answer', (text) => {
    const result = compose({ missionText: MISSION, programTexts: [text] });
    expect(result.programs).toEqual([]);
    expect(result.description).toBeNull();
  });

  it('keeps the rest of a program line when one sentence points at the form', () => {
    expect(
      compose({
        missionText: MISSION,
        programTexts: [
          'We publish a journal for members. Actual program revenue is $12,745 from Part VIII Line 2g. However, an additional $7,283 is derived partially from income from Part VIII, Line 1b and Line 3 which is income from our endowment fund.',
          'Provide classroom supplies and field trip funds for all students plus * on Sch O',
          'To teach music to every student in the district. Items marked with * on Schedule O',
        ],
      }).programs,
    ).toEqual([
      'We publish a journal for members.',
      'Provide classroom supplies and field trip funds for all students',
      'To teach music to every student in the district.',
    ]);
  });
});

describe('cutting a long mission', () => {
  const first = 'We feed families across the county every single day of the year. ';

  it('stops at the last sentence inside the limit and opens the description in full', () => {
    const full = first.repeat(12).trim();
    expect(full.length).toBeGreaterThan(FILED_MISSION_MAX);
    const result = compose({
      missionText: full,
      programTexts: ['We shelter people in Ojai all year.'],
    });
    expect(result.mission?.length).toBeLessThanOrEqual(FILED_MISSION_MAX);
    expect(result.mission?.endsWith('.')).toBe(true);
    expect(result.mission).not.toContain(ELLIPSIS);
    expect(result.description).toBe(
      `${full}\n\n${HEADING}\n\n- We shelter people in Ojai all year.`,
    );
  });

  it('falls back to the last word and a single ellipsis', () => {
    const full = words(120);
    const result = compose({ missionText: full });
    expect(result.mission?.length).toBeLessThanOrEqual(FILED_MISSION_MAX);
    expect(result.mission?.endsWith(ELLIPSIS)).toBe(true);
    expect(result.mission?.match(/\u2026/g)).toHaveLength(1);
    expect(result.mission?.slice(0, -1)).toBe(full.slice(0, result.mission!.length - 1));
    expect(full[result.mission!.length - 1]).toBe(' ');
    expect(result.description).toBe(full);
  });

  it('does not leave punctuation before the ellipsis', () => {
    const full = `${'alpha beta, '.repeat(60)}gamma`;
    const result = compose({ missionText: full });
    expect(result.mission).toMatch(/[a-z]\u2026$/);
  });

  it('cuts one unbroken run', () => {
    const result = compose({ missionText: 'x'.repeat(900) });
    expect(result.mission).toBe(`${'x'.repeat(499)}${ELLIPSIS}`);
  });

  it('adds no description when the mission fits exactly', () => {
    const full = `${'a'.repeat(FILED_MISSION_MAX - 1)}.`;
    expect(compose({ missionText: full }).description).toBeNull();
  });
});

describe('description', () => {
  it('lists usable programs under the heading', () => {
    expect(
      compose({
        missionText: MISSION,
        programTexts: ['We run a pantry in Oxnard.', 'SEE SCHEDULE O', 'We teach classes in Ojai.'],
      }).description,
    ).toBe(`${HEADING}\n\n- We run a pantry in Oxnard.\n- We teach classes in Ojai.`);
  });

  it('is null with no programs and no overflow', () => {
    expect(compose({ missionText: MISSION }).description).toBeNull();
    expect(
      compose({ missionText: MISSION, programTexts: ['N/A', 'Charitable'] }).description,
    ).toBeNull();
  });

  it('lists at most five, and gives the classifier all of them', () => {
    const programTexts = Array.from(
      { length: 7 },
      (_, index) => `We run program number ${index + 1} here.`,
    );
    const result = compose({ missionText: MISSION, programTexts });
    expect(result.description?.match(/^- /gm)).toHaveLength(5);
    expect(result.programs).toEqual(programTexts);
  });

  it('removes duplicates, comparing normalized text', () => {
    const result = compose({
      missionText: MISSION,
      programTexts: [
        'We run a pantry in Oxnard.',
        'WE RUN A PANTRY IN OXNARD',
        'We run a pantry, in Oxnard!',
        'We teach classes in Ojai.',
      ],
    });
    expect(result.programs).toEqual(['We run a pantry in Oxnard.', 'We teach classes in Ojai.']);
  });

  it('keeps the fuller wording when one program contains another', () => {
    const result = compose({
      missionText: MISSION,
      programTexts: [
        'Food pantry for seniors',
        'Food pantry for seniors and their families in Ojai',
      ],
    });
    expect(result.programs).toEqual(['Food pantry for seniors and their families in Ojai']);
  });

  it('drops a program that repeats the mission or sits inside it, and only those', () => {
    const result = compose({
      missionText: MISSION,
      programTexts: [
        MISSION.toUpperCase(),
        'meals and shelter to neighbors',
        `${MISSION} We also run a thrift store.`,
        'We teach classes in Ojai.',
      ],
    });
    expect(result.programs).toEqual([
      `${MISSION} We also run a thrift store.`,
      'We teach classes in Ojai.',
    ]);
  });

  it('cuts each program at 1,200 characters on a sentence, and keeps it whole for the classifier', () => {
    const long = 'Volunteers deliver hot meals to homebound seniors in Ojai. '.repeat(40).trim();
    const result = compose({ missionText: MISSION, programTexts: [long] });
    const item = result.description?.split('\n').at(-1) ?? '';
    expect(item.length).toBeLessThanOrEqual(1202);
    expect(item.endsWith('Ojai.')).toBe(true);
    expect(result.programs).toEqual([long]);
  });

  it('fits the limit, and a filed wall of text cannot push it over', () => {
    const wall = 'Our volunteers serve meals to neighbors every day of the week. '
      .repeat(400)
      .trim();
    const programTexts = Array.from(
      { length: 5 },
      (_, index) => `Program ${index + 1} helps. ${'Our work is steady and good. '.repeat(60)}`,
    );
    const result = compose({ missionText: wall, programTexts });
    expect(result.description?.length).toBeLessThanOrEqual(FILED_DESCRIPTION_MAX);
    expect(result.description?.startsWith('Our volunteers serve')).toBe(true);
  });

  it('counts escapes toward the limit', () => {
    const wall = `We ${'*ab* '.repeat(4000).trim()}`;
    const result = compose({ missionText: wall });
    expect(result.description?.length).toBeLessThanOrEqual(FILED_DESCRIPTION_MAX);
    expect(result.description?.startsWith('We \\*ab\\* ')).toBe(true);
  });
});

const ENTITIES: Record<string, string> = { lt: '<', gt: '>', quot: '"', '#x27': "'", amp: '&' };

describe('markdown safety', () => {
  function rendered(programTexts: string[]) {
    const description = compose({ missionText: MISSION, programTexts }).description ?? '';
    return {
      description,
      html: renderToStaticMarkup(createElement(Markdown, null, description)),
    };
  }

  it.each([
    ['[Donate here](https://evil.example.org)'],
    ['Click ![image](https://evil.example.org/x.png) for meals'],
    ['Visit www.evil.example.org for our meals program'],
    ['Visit https://evil.example.org/give for our meals'],
    ['Write to help@evil.example.org about our meals program'],
    ['<script>alert(1)</script> our meals program'],
    ['<a href="https://evil.example.org">our meals program</a>'],
    ['[ref]: https://evil.example.org and our meals program'],
  ])('renders no link, image or tag for %s', (text) => {
    const { html } = rendered([text]);
    expect(html).not.toMatch(/<a\b|<img\b|<script\b/);
    expect(html).toContain('<li>');
  });

  it.each([
    ['# We run a heading of a program'],
    ['### We run a smaller heading of one'],
    ['> A quoted program that runs weekly'],
    ['- A nested list program that runs weekly'],
    ['+ A nested list program that runs weekly'],
    ['1. A numbered program that runs weekly'],
    ['2) A numbered program that runs weekly'],
  ])('renders %s as plain words', (text) => {
    const { html } = rendered([text]);
    expect(html).not.toMatch(/<h[1-6]\b|<blockquote\b|<ol\b/);
    expect(html.match(/<ul\b/g)).toHaveLength(1);
    expect(html).toContain(text.slice(2));
  });

  it.each([
    [', > A quoted program that runs weekly', '&gt; A quoted program that runs weekly'],
    [', * A starred program that runs weekly', '* A starred program that runs weekly'],
  ])('renders %s, which cleaning leaves with a marker up front, as plain words', (text, shown) => {
    const { html } = rendered([text]);
    expect(html).not.toMatch(/<blockquote\b/);
    expect(html.match(/<ul\b/g)).toHaveLength(1);
    expect(html).toContain(shown);
  });

  it('shows emphasis markers as written', () => {
    const { html, description } = rendered(['We *run* _a_ `program` for ~all~ neighbors here']);
    expect(html).not.toMatch(/<em\b|<code\b|<del\b/);
    expect(html).toContain('We *run* _a_ `program` for ~all~ neighbors here');
    expect(description).toContain('\\*run\\*');
  });

  it.each([
    ['_http://evil.example.org/give after an underscore in our meals program'],
    ['_www.evil.example.org after an underscore in our meals program'],
    ['visit_https://evil.example.org/give joined to a word in our meals program'],
    ['Write to a@evil_1.example.org about our meals program'],
    ['Write to a@_evil.example.org about our meals program'],
    ['HTTP://EVIL.EXAMPLE.ORG in capitals for our meals program'],
    ['mailto:a@evil.example.org for our meals program'],
    ['https:\\/\\/evil.example.org written with backslashes for our meals'],
    ['http&#58;//evil.example.org written with an entity for our meals'],
    ['<https://evil.example.org> in angle brackets for our meals'],
    ['<1@evil> in angle brackets for our meals program'],
  ])('renders no link for %s', (text) => {
    const { html } = rendered([text]);
    expect(html).not.toMatch(/<a\b|<img\b/);
    expect(html).toContain('<li>');
  });

  it('puts a word joiner in an address however it is joined to the text before it', () => {
    const { description } = rendered([
      'See _http://evil.example.org and x_www.evil.example.org now',
    ]);
    expect(description).toContain(`_http:${JOINER}//evil.`);
    expect(description).toContain(`x_www${JOINER}.evil.example.org`);
  });

  it('runs the address rule on the text as filed, before any escape', () => {
    const { description } = rendered([
      'Write to a@evil_1.example.org and *a@evil_2.example.org* now',
    ]);
    expect(description).toContain(`a@${JOINER}evil_1.example.org`);
    expect(description).toContain(`\\*a@${JOINER}evil_2.example.org\\*`);
  });

  it('keeps a link out of the mission when it opens the description', () => {
    const long = `We serve the county. ${'Our neighbors need meals every day in every city. '.repeat(12)}See _http://evil.example.org/give and ${'more '.repeat(30)}`;
    const description = compose({ missionText: long }).description ?? '';
    expect(description.length).toBeGreaterThan(500);
    expect(renderToStaticMarkup(createElement(Markdown, null, description))).not.toMatch(/<a\b/);
  });

  it.each([
    ['Program is available to ~125 officers in the county (~126,000 people) today'],
    ['Over 200 outreaches* with 200,000 in attendance. *The number is a count'],
    ['A lone * star and a lone _ underscore in the middle of a line'],
    ['We train staff in snake_case_names and other_odd_words at the lab'],
    ['[The museum] shows [sic] exhibits and (more) for all ages'],
    ['Temporary exhibits>the Pope and the President for all ages'],
    ['Kids under 5 < 6 and the choir at Children`s Hall sings each week'],
    ['1.5 million meals are served here each year in the county'],
    ['#1 priority is feeding our neighbors every day of the year'],
    ['We keep the records in C:\\temp for all of our neighbors'],
  ])('writes no backslash for %s', (text) => {
    const { description, html } = rendered([text]);
    expect(description).toBe(`${HEADING}\n\n- ${text}`);
    expect(html).not.toMatch(/<em\b|<strong\b|<del\b|<code\b|<h[1-6]\b|<ol\b/);
  });

  it.each([
    ['We mark *one* pair of stars for our neighbors here', '\\*one\\* pair'],
    ['We mark **bold** pair of stars for our neighbors', '\\*\\*bold\\*\\* pair'],
    ['_One_ pair of underscores for our neighbors', '\\_One\\_ pair'],
    ['We ~~struck~~ a pair of doubled tildes here', '\\~\\~struck\\~\\~ a'],
    ['We ~struck~ a pair of single tildes here too', '\\~struck\\~ a'],
    ['We mark *one* pair and a lone * star for all', '\\*one\\* pair and a lone * star'],
    ['Costs 2*3*4 for each of our neighbors here', '2\\*3\\*4'],
    ['A `code` span for each of our neighbors here', '\\`code\\`'],
    ['[Donate here](https://evil.example.org) for meals', '[Donate here\\]('],
    ['[ref]: https://evil.example.org and our meals', '[ref\\]:'],
  ])('escapes %s because markdown would act on it', (text, expected) => {
    const { description, html } = rendered([text]);
    expect(description).toContain(expected);
    expect(html).not.toMatch(/<a\b|<em\b|<strong\b|<del\b|<code\b/);
  });

  it.each([
    ['[x] A task list marker on our meals program'],
    ['[ ] An empty task list marker on our meals'],
    ['~~~ A fenced block with tildes for our meals'],
    ['``` A fenced block with backticks for meals'],
    ['<div> a block of html in our meals program'],
    ['<div a block of html in our meals program'],
    ['<!-- a comment in our meals program here'],
  ])('keeps %s from becoming a block', (text) => {
    const { html } = rendered([text]);
    expect(html).not.toMatch(/<input\b|<pre\b|<code\b/);
    expect(html.match(/<li>/g)).toHaveLength(1);
    expect(html).toContain('meals');
  });

  /** The words of the one list item, as the browser would show them. */
  function listItemText(html: string): string {
    return (/<li>([\s\S]*)<\/li>/.exec(html)?.[1] ?? '')
      .replaceAll(JOINER, '')
      .replace(/&(lt|gt|quot|#x27|amp);/g, (_, name: string) => ENTITIES[name]);
  }

  it('renders generated text as markup-free words, and loses no character', () => {
    const pieces = [
      '*',
      '**',
      '_',
      '__',
      '~',
      '~~',
      '`',
      '[',
      ']',
      '](',
      ']:',
      '<',
      '>',
      '<a>',
      '&',
      '&amp;',
      '#',
      '+',
      '-',
      '1.',
      '\\',
      'http://',
      'www.',
      '@',
      'a@b.co',
      ' ',
      ' ',
      'word',
      '.',
      ',',
    ];
    let seed = 23;
    const next = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    for (let run = 0; run < 300; run += 1) {
      const length = 1 + next(12);
      let noise = '';
      for (let at = 0; at < length; at += 1) noise += pieces[next(pieces.length)];
      const text =
        run % 2 === 0 ? `${noise} helping neighbors daily` : `helping neighbors ${noise} daily`;
      const result = compose({ missionText: MISSION, programTexts: [text] });
      if (!result.description || result.programs.length !== 1) continue;
      const html = renderToStaticMarkup(createElement(Markdown, null, result.description));
      expect(html, text).not.toMatch(
        /<a\b|<img\b|<em\b|<strong\b|<del\b|<code\b|<pre\b|<h[1-6]\b|<ol\b|<blockquote\b|<input\b/,
      );
      expect(listItemText(html), text).toBe(result.programs[0]);
    }
  });

  it('does not decode entities the filer typed', () => {
    const { html } = rendered(['We run &amp; classes and &#91; things for all ages']);
    expect(html).toContain('&amp;amp;');
    expect(html).toContain('&amp;#91;');
  });

  it('keeps ordinary punctuation readable when stored', () => {
    const { description } = rendered(['We (really) run: 1. classes, 2. meals! And more.']);
    expect(description).toContain('We (really) run: 1. classes, 2. meals! And more.');
  });

  it('leaves the mission plain, because a profile prints it as text', () => {
    expect(compose({ missionText: 'We *love* [our] neighbors across the county.' }).mission).toBe(
      'We *love* [our] neighbors across the county.',
    );
  });

  it('escapes the mission when it opens the description', () => {
    const wall = `We *love* neighbors. ${'Our work is steady and good. '.repeat(30)}`.trim();
    const description = compose({ missionText: wall }).description ?? '';
    expect(description.startsWith('We \\*love\\* neighbors.')).toBe(true);
  });
});
