import { describe, expect, it } from 'vitest';

import { CITIES, POSTAL_PLACE_NAMES } from '@/data/cities';
import { ACRONYMS, CONTEXTUAL_NAMES, PROPER_NOUNS } from '@/data/proper-nouns';

import {
  cleanFiledText,
  closeCutOffText,
  isUsableFiledText,
  lastSentenceEnd,
  restoreCase,
  saysSeeScheduleO,
} from './clean-text';

const EM_DASH = '\u2014';
const EN_DASH = '\u2013';
const ELLIPSIS = '\u2026';

const org = { orgName: 'Sunrise Helpers' };

describe('isUsableFiledText', () => {
  it.each([
    [null],
    [undefined],
    [''],
    ['   '],
    ['N/A'],
    ['n/a'],
    ['NA'],
    ['N.A.'],
    ['None'],
    ['NONE.'],
    ['None during the year'],
    ['SEE SCHEDULE O'],
    ['SEE SCHEDULE O.'],
    ['See Sch O'],
    ['See Sch O Statement'],
    ['SEE SCH 0'],
    ['SEE SCHEDULE 0'],
    ['SCHEDULE 0'],
    ['SEE SCHEDULE O PART III'],
    ['SEE SCH O FOR A FULL DESCRIPTION OF THE PROGRAM.'],
    ['Other program services per Schedule O.'],
    ['SEE STATEMENT'],
    ['SEE STATEMENT O'],
    ['See attached'],
    ['See Attached Statement'],
    ['SEE GENERAL EXPLANATION STATEMENT ATTCHD'],
    ['See Statement of Grants and similar amounts paid.'],
    ['See above'],
    ['See below'],
    ['See Part III'],
    ['See Part III Statement'],
    ['Same as above'],
    ['Same as Part III line 1'],
    ['Not applicable'],
    ['NOT APPLICABLE TO THIS ORGANIZATION'],
    ['No activity'],
    ['No activity during the year'],
    ['No program services took place in 2023.'],
    ['There are no program activities beyond those in the mission statement.'],
    ['Inactive'],
    ['The organization was inactive during the year'],
    ['Nothing'],
    ['Nothing'.repeat(1)],
    ['0'],
    ['1234567890123456'],
    ['509(A)(2)'],
    ['Animal rescue'],
    ['Charitable'],
    ['CHARITABLE'],
    ['Educational'],
    ['Religious'],
    ['Social welfare'],
    ['Fraternal'],
    ['Benevolent'],
    ['Community service'],
    ['COMMUNITY SERVICE.'],
    ['Charitable and educational'],
    ['Educational & charitable'],
    ['Cultural, social and educational'],
    ['Other program services'],
    ['Various other programs'],
    ['Religious organization'],
    ['South Asia - See attached statement'],
    ['We did not have any programs since this was our first year.'],
    ['The organization did not conduct any activities during the year'],
    ['The Echo Society had no program service in 2025.'],
    ['Formed in 2023. There was no activity during the remainder of the year. No grants.'],
    ['The mission of the organization is described in Schedule O.'],
    ['Information about our mission can be found on Schedule O of this return.'],
    ['Our mission is set forth in Part III of Form 990'],
    ['FOR A DESCRIPTION OF THE MISSION SEE SCHEDULE O'],
    ['AS DESCRIBED IN SCHEDULE O'],
    ['Part VIII Line 2g'],
    ['The trustees are listed in Form 990, Part VIII.'],
  ])('rejects %s', (text) => {
    expect(isUsableFiledText(text)).toBe(false);
  });

  it.each([
    ['To provide meals to seniors in Oxnard'],
    ['MEDICAL RESEARCH'],
    ['TO TRAP FERAL AND STRAY CATS (SEE SCH O)'],
    ['TO HEAL, COMFORT AND PROMOTE HEALTH FOR THE COMMUNITIES WE SERVE. SEE SCHEDULE O'],
    ['No child should go hungry in Ventura County'],
    ['None of our neighbors should sleep outside'],
    ['See Spot Run literacy tutoring for children'],
    ['Community service and youth mentoring in Ojai'],
    ['Community service club'],
    ['We do not provide direct services to the children we help'],
    ['We had no place to go until the shelter opened its doors'],
    ['The organization has no operations other than grantmaking to schools'],
    ['Families can schedule a visit to our pantry every week'],
    ['Part 2 of our parenting series runs every spring in Ojai'],
    ['The line 1 bus stops at the door of our senior center'],
  ])('accepts %s', (text) => {
    expect(isUsableFiledText(text)).toBe(true);
  });
});

describe('saysSeeScheduleO', () => {
  it('finds the ways filers write it', () => {
    for (const text of ['SEE SCHEDULE O', 'see sch o', 'SEE SCH 0', '(CONTINUED ON SCHEDULE. O)']) {
      expect(saysSeeScheduleO(text)).toBe(true);
    }
    expect(saysSeeScheduleO('SEE STATEMENT O')).toBe(true);
    expect(saysSeeScheduleO('Our school schedule of classes')).toBe(false);
  });
});

describe('restoreCase', () => {
  it('puts shouting into sentence case and keeps the names', () => {
    expect(
      restoreCase(
        'THE THOUSAND OAKS LIBRARY FOUNDATION (TOLF) STRENGTHENS COMMUNITIES. TOLF SERVES CALIFORNIA.',
        { orgName: 'THOUSAND OAKS LIBRARY FOUNDATION' },
      ),
    ).toBe(
      'The Thousand Oaks Library Foundation (TOLF) strengthens communities. TOLF serves California.',
    );
  });

  it('leaves mixed case alone', () => {
    const text = 'We feed families in OXNARD and the surrounding county every week.';
    expect(restoreCase(text, org)).toBe(text);
  });

  it('leaves text too short to judge', () => {
    expect(restoreCase('YMCA', org)).toBe('YMCA');
    expect(restoreCase('', org)).toBe('');
  });

  it('applies from about seventy percent uppercase', () => {
    expect(restoreCase('WE FEED ALL NEIGHBORS IN oxnard', org)).toBe(
      'We feed all neighbors in Oxnard',
    );
    expect(restoreCase('We Feed ALL Neighbors IN Oxnard', org)).toBe(
      'We Feed ALL Neighbors IN Oxnard',
    );
  });

  it('capitalizes sentence starts and the pronoun', () => {
    expect(restoreCase('WHAT DO I DO? I HELP. I\'M HERE! "WE CARE."', org)).toBe(
      'What do I do? I help. I\'m here! "We care."',
    );
  });

  it('does not start a sentence after an abbreviation or initial', () => {
    expect(restoreCase('DR. SMITH VISITED MT. PINOS AND THE U.S. NAVY BASE.', org)).toBe(
      'Dr. smith visited Mt. pinos and the U.S. navy base.',
    );
    expect(restoreCase('ACME, INC. PROVIDES MEALS. ACME, INC. THE CLUB GROWS.', org)).toBe(
      'Acme, Inc. provides meals. Acme, Inc. The club grows.',
    );
  });

  it('restores proper nouns, multi-word first and whole words only', () => {
    expect(restoreCase('BOY SCOUTS OF AMERICA TROOPS IN NEWBURY PARK AND AMERICA', org)).toBe(
      'Boy Scouts of America troops in Newbury Park and America',
    );
    expect(restoreCase('A NEW OAKLANDER MOVED TO SIMI VALLEY LAST JUNE', org)).toBe(
      'A new oaklander moved to Simi Valley last June',
    );
  });

  it('knows God, the county, and possessives', () => {
    expect(
      restoreCase("SHARING GOD'S LOVE ACROSS VENTURA COUNTY AND CALIFORNIA'S COAST", org),
    ).toBe("Sharing God's love across Ventura County and California's coast");
  });

  it('restores every place in cities.ts', () => {
    const places = [
      ...CITIES,
      ...Object.keys(POSTAL_PLACE_NAMES).map((key) =>
        key
          .toLowerCase()
          .replace(/(^|\s)(\p{L})/gu, (_, gap, letter) => gap + letter.toUpperCase()),
      ),
    ];
    for (const place of places) {
      const out = restoreCase(`WE SERVE ${place.toUpperCase()} FAMILIES`, org);
      expect(out, place).toContain(place);
    }
  });

  it('restores the organization name, minding small words and its acronyms', () => {
    expect(
      restoreCase('THE YMCA OF SANTA CLARITA OPENED A BRANCH OF THE YMCA OF SANTA CLARITA', {
        orgName: 'YMCA OF SANTA CLARITA',
      }),
    ).toBe('The YMCA of Santa Clarita opened a branch of the YMCA of Santa Clarita');
    expect(
      restoreCase('WE ARE THE WIDGET MAKERS GUILD, INC. AND THE WIDGET MAKERS GUILD HELPS', {
        orgName: 'Widget Makers Guild Inc',
      }),
    ).toBe('We are the Widget Makers Guild, Inc. and the Widget Makers Guild helps');
  });

  it('accepts "and" for an ampersand and no apostrophe for one', () => {
    expect(
      restoreCase("THE WIDGETS AND GADGETS WOMEN'S LEAGUE MEETS MONTHLY", {
        orgName: 'WIDGETS & GADGETS WOMENS LEAGUE',
      }),
    ).toBe("The Widgets and Gadgets Women's League meets monthly");
  });

  it('keeps a name truncated by the filer usable', () => {
    expect(
      restoreCase('THE WIDGET MAKERS GUILD OF OJAI HELPS', { orgName: 'WIDGET MAKERS GUILD OF' }),
    ).toBe('The Widget Makers Guild of Ojai helps');
  });

  it('keeps an acronym the filer defined in parentheses, everywhere', () => {
    expect(restoreCase('THE WIDGET FUND (TWF) GIVES. TWF GRANTS AND TWF AWARDS GROW.', org)).toBe(
      'The widget fund (TWF) gives. TWF grants and TWF awards grow.',
    );
    expect(restoreCase('THE GROUP ("ABCD") GIVES. ABCD HELPS MANY PEOPLE.', org)).toBe(
      'The group ("ABCD") gives. ABCD helps many people.',
    );
  });

  it('does not keep ordinary words written in parentheses', () => {
    expect(restoreCase('A BOOK BY JANE (AUTHOR) AND (NEW) POEMS FOR ALL', org)).toBe(
      'A book by jane (author) and (new) poems for all',
    );
  });

  it('keeps known acronyms and vowel-less words', () => {
    expect(restoreCase('HIV TESTING, CPR AND PTSD CARE FOR YMCA AND VCDS MEMBERS', org)).toBe(
      'HIV testing, CPR and PTSD care for YMCA and VCDS members',
    );
    expect(restoreCase('TEACHING MY OWN SKY FACTS TO 5 KIDS AT 9 PM', org)).toBe(
      'Teaching my own sky facts to 5 kids at 9 pm',
    );
  });

  it('tells acronyms from the everyday word by context', () => {
    expect(restoreCase('JOIN US TO HELP US SERVE THE US ARMY AND THE US', org)).toBe(
      'Join us to help us serve the US army and the US',
    );
    expect(restoreCase('HIV/AIDS CARE AND TEACHING AIDS. PEOPLE WITH AIDS', org)).toBe(
      'HIV/AIDS care and teaching aids. People with AIDS',
    );
    expect(restoreCase('STEM EDUCATION AND STEM CELL RESEARCH', org)).toBe(
      'STEM education and stem cell research',
    );
    expect(restoreCase('IN MAY WE MAY MARCH UNTIL MARCH 4 AND MAY 5', org)).toBe(
      'In May we may march until March 4 and May 5',
    );
  });

  it('keeps initials, but not the ones set in lower case', () => {
    expect(restoreCase('THE H.O.P.E. PROGRAM (I.E., A CLASS) RUNS AT 9 A.M.', org)).toBe(
      'The H.O.P.E. program (i.e., a class) runs at 9 a.m.',
    );
  });

  it.each([
    [
      'THE LITTLE LEAGUE BASEBALL INCORPORATED SEASON',
      'The Little League Baseball Incorporated season',
    ],
    ['THE HUMANE SOCIETY GAVE 98% OF EVERY DOLLAR', 'The Humane Society gave 98% of every dollar'],
    [
      'WE SUPPORT THE RONALD MCDONALD FAMILY ROOM TODAY',
      'We support the Ronald McDonald Family Room today',
    ],
    [
      'WITH THE US FISH AND WILDLIFE SERVICE AND THE U.S. FISH AND WILDLIFE SERVICE',
      'With the US Fish and Wildlife Service and the U.S. Fish and Wildlife Service',
    ],
    ['VIDEOS ON TIKTOK AND RELAY FOR LIFE EVENTS', 'Videos on TikTok and Relay for Life events'],
    [
      'THE GIRL SCOUT LEADERSHIP EXPERIENCE FOR ALL',
      'The Girl Scout Leadership Experience for all',
    ],
    [
      'GIRL SCOUT GOLD, SILVER AND BRONZE AWARDS WON',
      'Girl Scout Gold, Silver and Bronze Awards won',
    ],
    [
      'EIGHT WEST COAST PREMIERES IN SAN LUIS OBISPO COUNTY',
      'Eight West Coast premieres in San Luis Obispo County',
    ],
    [
      'CLEAN-UP OF SANTA PAULA CREEK IN THE CENTRAL VALLEY',
      'Clean-up of Santa Paula Creek in the Central Valley',
    ],
    [
      'THE AL-ANON INFORMATION SERVICE AND KNIGHTS OF COLUMBUS COUNCIL 9969',
      'The Al-Anon Information Service and Knights of Columbus Council 9969',
    ],
    [
      'THE SIMI VALLEY POLICE DEPARTMENT AND SERTOMA CLUB',
      'The Simi Valley Police Department and Sertoma Club',
    ],
    [
      'MATERIALS FOR OLD AND NEW TESTAMENTS AND HOLY SCRIPTURES',
      'Materials for Old and New Testaments and Holy Scriptures',
    ],
    [
      'ACCREDITED BY CARF, ON TV IN FY 2024/2025 AND FYE 6/30/25',
      'Accredited by CARF, on TV in FY 2024/2025 and FYE 6/30/25',
    ],
    [
      'CALIFORNIA CASA, NATIONAL CASA AND THE CI VIEW STUDENT NEWS',
      'California CASA, National CASA and the CI View student news',
    ],
    [
      "HEPATITIS C CARE AND LEAST BELL'S VIREO SURVEYS",
      "Hepatitis C care and least Bell's vireo surveys",
    ],
    [
      'ARTISTS SUCH AS J.S. BACH AND THE P.K. SHAH LABORATORY',
      'Artists such as J.S. Bach and the P.K. Shah laboratory',
    ],
    [
      'REGULAR SCHOOL YEAR SEPT. TO MAY AND SUMMER CAMP',
      'Regular school year Sept. to May and summer camp',
    ],
    [
      'WE SERVE LOS ANGELES CO., SANTA BARBARA CO. AND VENTURA CO.',
      'We serve Los Angeles Co., Santa Barbara Co. and Ventura Co.',
    ],
  ])('restores the names in "%s"', (text, expected) => {
    expect(restoreCase(text, org)).toBe(expected);
  });

  it.each([
    [
      'AN ARMY OF VOLUNTEERS WITH ARMY GARRISON YOUTH CENTERS',
      'An army of volunteers with Army garrison youth centers',
    ],
    [
      'A RAINBOW OVER OJAI AND RAINBOW PROVIDES A PLACE FOR GIRLS',
      'A rainbow over Ojai and Rainbow provides a place for girls',
    ],
    [
      'A PERK OF THE JOB. PERK ADVOCATES FOR PARENTS',
      'A perk of the job. PERK advocates for parents',
    ],
    [
      'INSIGHT AND K12 PROVIDE TOOLS TO GIVE INSIGHT TO KIDS',
      'Insight and K12 provide tools to give insight to kids',
    ],
    [
      'FAMILY TO FAMILY HELP AND FAMILY TO FAMILY EDUCATION COURSES',
      'Family to family help and Family to Family education courses',
    ],
    ['ROUGH WORDS MAY MAR A SEPT. TO MAY CALENDAR', 'Rough words may mar a Sept. to May calendar'],
    [
      'WE TAUGHT INFANT MASSAGE WINC AND THE TRADITION OF INFANT MASSAGE',
      'We taught Infant Massage WINC and the tradition of infant massage',
    ],
  ])('capitalizes an everyday word only in its context: "%s"', (text, expected) => {
    expect(restoreCase(text, org)).toBe(expected);
  });

  it('writes a listed plural in place of the capitals the filer defined', () => {
    expect(
      restoreCase(
        'LICENSED THERAPISTS (LMFTS), SOCIAL WORKERS (LCSWS) AND DISC JOCKEYS (DJS)',
        org,
      ),
    ).toBe('Licensed therapists (LMFTs), social workers (LCSWs) and disc jockeys (DJs)');
  });

  it('lets the name lists outrank the way the Directory writes the organization', () => {
    expect(
      restoreCase('CI UNIVERSITY AUXILIARY SERVICES, INC. RUNS ALL FOOD OPERATIONS', {
        orgName: 'Ci University Auxiliary Services Inc',
      }),
    ).toBe('CI University Auxiliary Services, Inc. runs all food operations');
    expect(
      restoreCase("HEALTH CARE LA IPA'S MISSION IS TO HELP", { orgName: 'Health Care la Ipa' }),
    ).toBe("Health Care LA IPA's mission is to help");
  });

  it('leaves letters between periods alone', () => {
    expect(restoreCase('CULTURAL AC.VI.ES AND WWW.YMCA.ORG FOR ALL', org)).toBe(
      'Cultural ac.vi.es and www.ymca.org for all',
    );
  });

  it('keeps abbreviations that read as words in lower case', () => {
    expect(restoreCase('ACADEMIC AFFAIRS INTERNSHP FND AND CASE MGMT AT CSUN', org)).toBe(
      'Academic affairs internshp fnd and case mgmt at CSUN',
    );
  });

  it('does not start a sentence after e.g., i.e. or a state or county abbreviation', () => {
    expect(restoreCase('WE SERVE FAMILIES, E.G. THE HOMELESS, AND OTHERS', org)).toBe(
      'We serve families, e.g. the homeless, and others',
    );
    expect(restoreCase('WE SERVE KIDS, I.E. THE YOUNGEST ONES IN OJAI', org)).toBe(
      'We serve kids, i.e. the youngest ones in Ojai',
    );
    expect(restoreCase('WE WORK ACROSS CALIF. THE STATE HELPS', org)).toBe(
      'We work across Calif. the state helps',
    );
    expect(restoreCase('RESIDENTS OF VENTURA CO. THE SEAT OF THE COUNTY', org)).toBe(
      'Residents of Ventura Co. the seat of the county',
    );
  });

  it('starts a sentence after a form reference', () => {
    expect(restoreCase('REPORTED ON LINE 1B. THE REST IS HERE', org)).toBe(
      'Reported on line 1b. The rest is here',
    );
  });

  it('keeps the invariant for every listed name', () => {
    const names = [...PROPER_NOUNS, ...ACRONYMS, ...CONTEXTUAL_NAMES.map((entry) => entry.name)];
    for (const name of names) {
      const sample = `WE HELP ${name.toUpperCase()} EVERY DAY`;
      expect(restoreCase(sample, org).toLowerCase(), name).toBe(sample.toLowerCase());
    }
  });

  it('comes back as spelled for every listed name', () => {
    for (const name of [...PROPER_NOUNS, ...ACRONYMS]) {
      expect(restoreCase(`WE HELP ${name.toUpperCase()} EVERY DAY`, org), name).toContain(name);
    }
  });

  it('never changes anything but letter case', () => {
    const samples = [
      'THE THOUSAND OAKS LIBRARY FOUNDATION (TOLF) STRENGTHENS COMMUNITIES.',
      'STRASSE GROSS WEISS \u00df\u00df\u00df HIJ KLM NOP',
      'I\u0307STANBUL \u0130ZMIR \u0130 \u0130\u0130 GROUP OF FRIENDS',
      '\u03a3\u0391\u03a3 \u039b\u039f\u0393\u039f\u03a3 WORDS WORDS WORDS',
      '\ufb01 \ufb02 \u0149 \u01f0 UNUSUAL LETTERS IN CAPS HERE',
      'A.B.C. U.S. E.G. (XYZ) "QUOTED" [BRACKET] 501(C)(3) 4-H K-12',
      'TABS\tAND\nNEWLINES  AND   SPACES STAY PUT',
    ];
    for (const sample of samples) {
      const output = restoreCase(sample, org);
      expect(output.toLowerCase()).toBe(sample.toLowerCase());
    }
  });

  it('keeps the invariant on generated text', () => {
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZ   .,;:!?()"\'-/&0123456789\u00df\u0130\u03a3\u0149';
    let seed = 7;
    const next = (limit: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % limit;
    };
    for (let run = 0; run < 300; run += 1) {
      const length = 8 + next(120);
      let sample = '';
      for (let at = 0; at < length; at += 1) sample += alphabet[next(alphabet.length)];
      const options = { orgName: run % 2 === 0 ? 'SUNRISE HELPERS INC' : sample.slice(0, 20) };
      expect(restoreCase(sample, options).toLowerCase()).toBe(sample.toLowerCase());
    }
  });
});

describe('cleanFiledText', () => {
  const clean = (text: string) => cleanFiledText(text, org);

  it('collapses whitespace and removes control characters', () => {
    expect(clean('  We  feed\tfamilies\r\n\tin Oxnard\u0007. ')).toBe(
      'We feed families in Oxnard.',
    );
    expect(clean('We feed\u00a0families\u200b nightly')).toBe('We feed families nightly');
  });

  it('removes a filing software space placeholder', () => {
    expect(clean('REPAIR NBSP;ROOFS NBSP;AND NBSP;RESTORE HOPE')).toBe(
      'Repair roofs and restore hope',
    );
  });

  it('repairs a dash after clause punctuation', () => {
    expect(clean('WE PLAN.- WE BUILD.- WE SERVE.')).toBe('We plan. We build. We serve.');
    expect(clean('Programs include: - tutoring; - meals')).toBe(
      'Programs include: tutoring; meals',
    );
    expect(clean('Great work.-See how')).toBe('Great work. See how');
    expect(clean('Services for youth: -5 percent fees')).toBe(
      'Services for youth: -5 percent fees',
    );
  });

  it('adds a missing space after sentence punctuation', () => {
    expect(clean('We feed people.We house them.')).toBe('We feed people. We house them.');
    expect(clean('WE FEED PEOPLE.WE HOUSE THEM,CLOTHE THEM;LOVE THEM')).toBe(
      'We feed people. We house them, clothe them; love them',
    );
    expect(clean('Our goals:serve and grow')).toBe('Our goals: serve and grow');
  });

  it('leaves web addresses, initials, numbers and degrees intact', () => {
    expect(clean('Visit www.example.org or https://example.org/a.b today.')).toBe(
      'Visit www.example.org or https://example.org/a.b today.',
    );
    expect(clean('Our U.S.A. work, 1,000 meals at $3.50 each, led by a Ph.D.')).toBe(
      'Our U.S.A. work, 1,000 meals at $3.50 each, led by a Ph.D.',
    );
  });

  it('tidies space around punctuation and doubled marks', () => {
    expect(clean('We feed families , and seniors .')).toBe('We feed families, and seniors.');
    expect(clean('We feed families,, seniors.. And so on...')).toBe(
      'We feed families, seniors. And so on...',
    );
  });

  it('removes doubled small words only', () => {
    expect(clean('We serve the the county and and work in in of of Ojai')).toBe(
      'We serve the county and work in of Ojai',
    );
    expect(clean('A bye bye party with hold hold steps')).toBe(
      'A bye bye party with hold hold steps',
    );
    expect(clean('The the end')).toBe('The end');
  });

  it('turns em and en dashes into commas or colons, and leaves none', () => {
    expect(clean(`Food pantry ${EM_DASH} open every weekday for all neighbors`)).toBe(
      'Food pantry: open every weekday for all neighbors',
    );
    expect(clean(`We feed people in need ${EN_DASH} a lifeline for many of them`)).toBe(
      'We feed people in need, a lifeline for many of them',
    );
    expect(clean(`We feed ${EM_DASH} every day ${EM_DASH} in Oxnard.`)).toBe(
      'We feed, every day, in Oxnard.',
    );
    expect(clean(`Reading${EM_DASH}writing and arithmetic for all adults`)).toBe(
      'Reading: writing and arithmetic for all adults',
    );
    const cleaned = clean(`A ${EM_DASH} B ${EN_DASH} C ${EM_DASH}`);
    expect(cleaned).not.toMatch(/[\u2012-\u2015\u2212]/);
  });

  it('keeps ranges and compounds as hyphens', () => {
    expect(clean(`Ages 5${EN_DASH}18 and grades K${EN_DASH}12 in 2021 ${EN_DASH} 2022`)).toBe(
      'Ages 5-18 and grades K-12 in 2021-2022',
    );
  });

  it('reads two hyphens as a dash', () => {
    expect(clean('MOORPARK FOOD PANTRY--HELPING POOR IN MOORPARK')).toBe(
      'Moorpark food pantry: helping poor in Moorpark',
    );
  });

  it('turns the filing software question mark for a dash back into a comma', () => {
    expect(clean('for reporters of all kinds?employed or not')).toBe(
      'for reporters of all kinds, employed or not',
    );
  });

  it('strips pointers at the end and in parentheses anywhere', () => {
    expect(clean('We feed families. See Schedule O for continuation')).toBe('We feed families.');
    expect(clean('We feed families. SEE SCHEDULE O.')).toBe('We feed families.');
    expect(clean('We feed families.-See schedule O for more detail.')).toBe('We feed families.');
    expect(clean('We feed families, (continued on Schedule O)and neighbors')).toBe(
      'We feed families, and neighbors',
    );
    expect(clean('WE SERVE. (CONTINUED ON SCHEDULE. O)THE TEAM GROWS')).toBe(
      'We serve. The team grows',
    );
    expect(clean('WE SERVE. -- SEE SCHEDULE O FOR CONTINUATION >THE TEAM GROWS')).toBe(
      'We serve. The team grows',
    );
    expect(clean('TO TRAP FERAL AND STRAY CATS (SEE SCH O)')).toBe('To trap feral and stray cats');
    expect(clean('SEE SCHEDULE OTO PROVIDE AFFORDABLE HOUSING FOR FAMILIES')).toBe(
      'To provide affordable housing for families',
    );
  });

  it('drops list bullets a filing ran together', () => {
    expect(clean('- Written newsletters for members')).toBe('Written newsletters for members');
    expect(clean('WE HELP.> WE TEACH.* WE LEAD')).toBe('We help. We teach. We lead');
  });

  it.each([
    [
      'The organization feeds the hungry. See form 990 part III for details.',
      'The organization feeds the hungry.',
    ],
    [
      'THE ORGANIZATION FEEDS THE HUNGRY. SEE PART III, LINE 4A FOR PROGRAM DETAILS.',
      'The organization feeds the hungry.',
    ],
    ['We feed the hungry. See Part III for details.', 'We feed the hungry.'],
    [
      'Costs to prepare the grounds. Program costs of $45,560 Items marked with an * in schedule O. More was spent on buildings',
      'Costs to prepare the grounds. More was spent on buildings',
    ],
    [
      'We publish a journal. Actual revenue is $12,745 from Part VIII Line 2g.',
      'We publish a journal.',
    ],
    [
      'Revenue of $857 was derived from Part VIII, Line 1b. Also, we hold meetings.',
      'Also, we hold meetings.',
    ],
    [
      'We keep an endowment. The trustees are listed in Form 990, Part VIII.',
      'We keep an endowment.',
    ],
    [
      'We run stores. The costs are on line 10b of page 9. We give grants.',
      'We run stores. We give grants.',
    ],
    ['Grants are non-cash and are shown in schedule M. We collect toys.', 'We collect toys.'],
    [
      'We hold meetings. Revenue came from Part VIII, Line 3. These expenses are given on Part IX, Line 12.',
      'We hold meetings.',
    ],
    ['We hold meetings. Details are on Sch. O. We also teach.', 'We hold meetings. We also teach.'],
  ])('drops the sentences of "%s" that only point at the form', (text, expected) => {
    expect(clean(text)).toBe(expected);
  });

  it.each([
    ['Field trips for all students plus * on Sch O', 'Field trips for all students'],
    ['Music for every student. Items marked with * on Schedule O', 'Music for every student.'],
    ['We serve families and children as described in Schedule O', 'We serve families and children'],
    [
      'We serve families and children, as detailed in the attached Schedule O.',
      'We serve families and children',
    ],
  ])('drops the pointer that closes "%s"', (text, expected) => {
    expect(clean(text)).toBe(expected);
  });

  it('keeps a long sentence that also cites the form, without the line it cites', () => {
    const before =
      'Specifically, the organization operates three thrift stores and all program services directly related to the operation of the stores are included in cost of goods sold';
    expect(clean(`${before} on line 10b of page 9. We also give grants.`)).toBe(
      `${before}. We also give grants.`,
    );
  });

  it.each([
    ['Families can schedule a visit to our center. We feed them.'],
    ['Part 1 of the training was given to 20 parents. They came back.'],
    ['The line 1 bus stops at our door. We feed riders.'],
    ['Each family gets a schedule of classes on page 3. We teach them.'],
  ])('keeps "%s", which only sounds like the form', (text) => {
    expect(clean(text)).toBe(text);
  });

  it('never rewords and never fixes a spelling', () => {
    expect(clean('PROVIDE RESOUURCES FOR THE COMUNITY')).toBe(
      'Provide resouurces for the comunity',
    );
    expect(clean('Services for childrens of the comunity')).toBe(
      'Services for childrens of the comunity',
    );
  });

  it('never returns a dash the site does not allow', () => {
    expect(clean(`\u2012 \u2015 \u2212 text ${EM_DASH}${EM_DASH} text`)).not.toMatch(
      /[\u2012-\u2015\u2212]/,
    );
  });
});

describe('closeCutOffText', () => {
  const close = (filed: string) => closeCutOffText(cleanFiledText(filed, org), filed);

  it.each([
    ['TO HELP ALCOHOLICS STAY SOBER AND TO HEL', 'To help alcoholics stay sober'],
    ['TO CONTRUBUTE TO ORGANIZATIONS TO ENCOUR', 'To contrubute to organizations'],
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
  ])('trims a word cut at a field limit in "%s"', (filed, kept) => {
    expect(close(filed)).toBe(`${kept}${ELLIPSIS}`);
  });

  it.each([
    [
      'Our mission is to help the less fortunate around the',
      'Our mission is to help the less fortunate',
    ],
    [
      'Empowering families by providing educational life and',
      'Empowering families by providing educational life',
    ],
    ['Improve training and interaction between', 'Improve training and interaction'],
    ['Keep in mind the concepts of', 'Keep in mind the concepts'],
    ['We serve families, and the', 'We serve families'],
    ['Help for those and/or', 'Help for those'],
  ])('trims the function words off the end of "%s"', (filed, kept) => {
    expect(close(filed)).toBe(`${kept}${ELLIPSIS}`);
  });

  it('keeps the end mark when trimming reaches a finished sentence', () => {
    expect(close('We feed families. And the')).toBe('We feed families.');
  });

  it('drops the last word at 1,000 characters whatever it is', () => {
    const filed = `${'word '.repeat(199)}whole`;
    expect(filed).toHaveLength(1000);
    expect(close(filed)).toBe(`${'word '.repeat(198)}word${ELLIPSIS}`);
  });

  it('keeps the last word when the filed text stopped on punctuation', () => {
    const filed = `${'word '.repeat(198)}whole end,`;
    expect(filed).toHaveLength(1000);
    expect(close(filed)).toBe(`${'word '.repeat(198)}whole end`);
  });

  it.each([
    ['Taxpayer operates youth basketball clubs'],
    ['SERVICE TO THE CHILDREN OF THE COMMUNITY'],
    ['Social motorcycle club and race promoter'],
    ['Housing and education for 8 school girls'],
    ['FUNDING OF PUBLIC SCHOOL EDUCATIONAL NEEDS - 501C3'],
    ['Oversee and maintain community neighborhood assets'],
    ['Provide ongoing training for teachers in Rwanda, Africa'],
    ['PROVIDE GRANTS FOR LAKE SHERWOOD COUNTRY CLUB EMPLOYEES'],
    ['Raise and contribute funds to support MATES School'],
  ])('leaves a finished last word at a cut length: "%s"', (filed) => {
    expect(close(filed)).toBe(cleanFiledText(filed, org));
  });

  it('only reads the last word at a cut length', () => {
    const filed = 'We fed everyone in the valley this year and more bask';
    expect(filed).not.toHaveLength(50);
    expect(close(filed)).toBe(filed);
  });

  it.each([
    ['We feed the hungry and all of the county.'],
    ['Will you help us feed them?'],
    ['Help us feed them!'],
    ['We feed them and more...'],
    [`We feed them and more${ELLIPSIS}`],
    ['We feed "the hungry and the."'],
    ['Food and shelter for all'],
    ['Ages 18 and over'],
    ['Services for the people of Portland, OR'],
    ['Softball in Division A'],
    ['To improve the communities we live in'],
    ['For the people they care for'],
    ['For the neighbors who work with'],
    ['Teaching children to dream'],
  ])('never adds an ellipsis to "%s"', (filed) => {
    expect(close(filed)).not.toContain(ELLIPSIS.repeat(2));
    expect(close(filed)).toBe(cleanFiledText(filed, org));
  });

  it('gives back a text that is only function words', () => {
    expect(closeCutOffText('of the', 'of the')).toBe('of the');
  });
});

describe('lastSentenceEnd', () => {
  it('finds the last sentence inside the limit', () => {
    expect(lastSentenceEnd('One two. Three four. Five six', 22)).toBe(20);
    expect(lastSentenceEnd('One two. Three four. Five six', 10)).toBe(8);
    expect(lastSentenceEnd('No sentence ends here', 10)).toBe(-1);
  });

  it('skips abbreviations and list numbers', () => {
    expect(lastSentenceEnd('Help from Dr. Lee and 1. Food and St. Mary', 42)).toBe(-1);
    expect(lastSentenceEnd('Acme, Inc. provides meals', 25)).toBe(-1);
  });

  it('keeps a closing quote with its sentence', () => {
    expect(lastSentenceEnd('We say "go." Then we go', 15)).toBe(12);
  });

  it.each([
    ['We feed families, e.g. the homeless and more'],
    ['We feed families, i.e. those in need'],
    ['We feed families, E.G. The homeless and more'],
    ['We work across Calif. the state'],
    ['We work across Ariz. and Colo. the two'],
    ['We help residents of Ventura Co. the county seat'],
    ['We help residents of Ventura Co. We also teach'],
  ])('finds no sentence end in "%s"', (text) => {
    expect(lastSentenceEnd(text, text.length)).toBe(-1);
  });

  it('still ends a sentence on a state that spells a word, and on a company', () => {
    expect(lastSentenceEnd('Many are ill. The rest', 22)).toBe(13);
    expect(lastSentenceEnd('Acme Co. The club grows', 23)).toBe(8);
  });

  it('reads a digit straight after a period as the next list item', () => {
    expect(lastSentenceEnd('We fund health benefits.3. To provide a forum', 45)).toBe(24);
    expect(lastSentenceEnd('Programs are: 1. Food.2. Shelter.3. Legal help', 46)).toBe(33);
    expect(lastSentenceEnd('Programs are: 1. Food.2. Shelter.3. Legal help', 30)).toBe(22);
  });

  it('still ends a sentence on a price or a form line', () => {
    expect(lastSentenceEnd('Meals cost $3.50. We serve', 26)).toBe(17);
    expect(lastSentenceEnd('See line 3. We serve', 20)).toBe(11);
    expect(lastSentenceEnd('Costs are on line 1b. We serve', 30)).toBe(21);
    expect(lastSentenceEnd('See Schedule O. We serve', 24)).toBe(15);
  });
});
