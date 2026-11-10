// Text as filed with the IRS, made fit to show the public. Spacing, punctuation artifacts and
// letter case change, and sentences that only point at the tax form go. The filer's other words
// and spelling do not change: a typo stays as filed.

import { ACRONYMS, CONTEXTUAL_NAMES, PROPER_NOUNS } from '@/data/proper-nouns';

import { displayName } from '../normalize';

const MIN_USABLE_LETTERS = 15;

const SHOUTING_SHARE = 0.7;
const SHOUTING_MIN_LETTERS = 8;

/** A parenthesized word this long or shorter can be an acronym the filer is defining. */
const DEFINED_ACRONYM_MAX = 8;

const LETTER = /\p{L}/gu;
const UPPER_LETTER = /\p{Lu}/gu;
const NOT_INSIDE_WORD = String.raw`(?<![\p{L}\p{N}])`;
const WORD_ENDS = String.raw`(?![\p{L}\p{N}])`;

// ---------------------------------------------------------------------------
// Pointers to other parts of the return
// ---------------------------------------------------------------------------

/** Schedule O as filers write it: SCHEDULE O, SCH O, SCH 0, SCHEDULE. O */
const SCHEDULE_O = String.raw`sch(?:edule|ed)?\.?\s*\.?\s*[o0]`;

const POINTERS = [
  // In parentheses it can sit anywhere: preparer software cuts a long answer at the field limit,
  // writes "(CONTINUED ON SCHEDULE O)" at the cut and carries on with the rest of the sentence.
  new RegExp(
    String.raw`\(\s*(?:see|continued|cont\.?|cont'd)\b[^()]*?\b${SCHEDULE_O}\b[^()]*\)`,
    'gi',
  ),
  new RegExp(String.raw`\bsee\s+${SCHEDULE_O}\s+for\s+continuation\b`, 'gi'),
  // Written out, it closes the answer: "See Schedule O for more detail."
  new RegExp(
    String.raw`\b(?:see|continued\s+on|cont\.?\s+on|per)\s+(?:the\s+)?(?:attached\s+)?` +
      String.raw`(?:${SCHEDULE_O}\b(?:\s+statement)?|statement|attachment)(?:\s+for\b[^.]*)?\.?\s*$`,
    'i',
  ),
  // One filer's software dropped the space: "SEE SCHEDULE OTO PROVIDE".
  new RegExp(String.raw`^see\s+${SCHEDULE_O}(?=(?:to|the|our|we)\s)`, 'i'),
  // A tail after a real statement: "... as described in Schedule O", "... plus * on Sch O".
  new RegExp(
    String.raw`,?\s*\bas\s+(?:described|detailed|explained|listed|noted|outlined|shown|set\s+forth)\s+` +
      String.raw`(?:in|on)\s+(?:the\s+)?(?:attached\s+)?${SCHEDULE_O}\b\.?\s*$`,
    'i',
  ),
  new RegExp(
    String.raw`\s*(?:\bplus\s+|\bitems\s+marked\s+with\s+(?:an\s+)?)?\*\s*(?:on|in|see)\s+${SCHEDULE_O}\b\.?\s*$`,
    'i',
  ),
];

/** True when the text sends the reader to Schedule O for some or all of the answer. */
export function saysSeeScheduleO(text: string): boolean {
  return new RegExp(String.raw`\b${SCHEDULE_O}\b|\bstatement\s+o\b`, 'i').test(text);
}

function stripPointers(text: string): string {
  return POINTERS.reduce((out, pointer) => out.replace(pointer, ' '), text);
}

/** Places only the tax form has. "Schedule A", "Schedule E" and "Schedule I" are also English. */
const FORM_PLACE = new RegExp(
  [
    String.raw`\b${SCHEDULE_O}\b`,
    String.raw`\bschedule\s+[b-df-hj-nr](?![-\w])`,
    String.raw`\bform\s*990\b`,
    String.raw`\b(?:part|pt\.?)\s*[ivx\d]+\b[\s,.:-]*(?:lines?|ln\.?)\s*\d`,
    String.raw`\blines?\s*\d+[a-z]?\s+of\s+page\s*\d`,
  ].join('|'),
  'i',
);

/** "Part III" and "line 4" alone can mean anything, so they count only straight after a pointer. */
const POINTS_AT_BARE_PLACE =
  /\b(?:see|refer\s+to|(?:described|detailed|explained|listed|reported|shown|given|included|found|stated|set\s+forth|continued)\s+(?:in|on|at|under))\s+(?:the\s+)?(?:part\s+[ivx]+\b|lines?\s*\d)/i;

/** At this length a sentence that cites the form is saying something else as well. */
const LONGEST_POINTER_SENTENCE_WORDS = 30;

const TRAILING_FORM_LINE =
  /\s+(?:on|in|at|from)\s+(?:the\s+)?lines?\s*\d+[a-z]?\s+of\s+page\s*\d+(?=[.!?]?\s*$)/i;

function onlyPointsAtTheForm(sentence: string): boolean {
  return (
    sentence.trim().split(/\s+/).length < LONGEST_POINTER_SENTENCE_WORDS &&
    (FORM_PLACE.test(sentence) || POINTS_AT_BARE_PLACE.test(sentence))
  );
}

/** Sentences that send the reader to a schedule, part or line tell the public nothing. */
function dropFormSentences(text: string): string {
  return sentences(text)
    .filter((sentence) => !onlyPointsAtTheForm(sentence))
    .map((sentence) => sentence.replace(TRAILING_FORM_LINE, ''))
    .join('');
}

// ---------------------------------------------------------------------------
// Artifact repair
// ---------------------------------------------------------------------------

const WEB_ADDRESS =
  /^[("'[]*(?:https?:\/\/|www\.|[^\s@]+@|[\w-]+(?:\.[\w-]+)*\.(?:com|org|net|edu|gov|info|biz|io)(?:[/)"'\],.;:]|$))/i;

/** A dash a writer used as punctuation. Two hyphens are how a typewriter spells an em dash. */
const DASH = /\s*(?:[\u2012\u2013\u2014\u2015\u2212]|-{2,})\s*/gu;
const NUMBER_RANGE = /(?<=\d)\s*[\u2012\u2013\u2014\u2015\u2212]\s*(?=\d)/gu;
const COMPOUND_EN_DASH = /(?<=[\p{L}\p{N}])\u2013(?=[\p{L}\p{N}])/gu;

/** Words before a lone dash short enough to read as a label, as in "Food pantry: open weekly". */
const DASH_LABEL_WORDS = 4;

function replaceDashes(text: string): string {
  return text
    .replace(NUMBER_RANGE, '-')
    .replace(COMPOUND_EN_DASH, '-')
    .replace(/[\u2010\u2011]/g, '-')
    .replace(DASH, (dash, offset: number, whole: string) => {
      const before = whole.slice(0, offset);
      const after = whole.slice(offset + dash.length);
      if (!before.trim() || !after.trim()) return ' ';
      if (/[.,;:!?(]$/.test(before)) return ' ';
      const sentence = before.slice(before.search(/[^.!?;:]*$/));
      const restOfSentence = /^[^.!?]*/.exec(after)?.[0] ?? '';
      const paired = new RegExp(DASH.source, 'u').test(sentence + ' ' + restOfSentence);
      if (!paired && sentence.trim().split(/\s+/).length <= DASH_LABEL_WORDS) return ': ';
      return ', ';
    });
}

/** Spaces that software lost around punctuation, one whitespace-free token at a time. */
function repairToken(token: string): string {
  if (WEB_ADDRESS.test(token)) return token;
  return token
    .replace(/(\p{L}{2,})\.(?=(\p{L}+))/gu, (found, before: string, after: string) =>
      // Ph.D and Ed.D are not two sentences, and neither is a run of tiny fragments.
      (before.length <= 3 && after.length === 1) || (before.length <= 2 && after.length <= 2)
        ? found
        : `${before}. `,
    )
    .replace(/(\p{Ll})\?(?=\p{Ll})/gu, '$1, ') // The filing software turned an em dash into "?".
    .replace(/(\p{L})([?!])(?=\p{L})/gu, '$1$2 ')
    .replace(/([\p{L}\p{N})])([,;])(?=\p{L})/gu, '$1$2 ')
    .replace(/(\p{L}):(?=\p{L})/gu, '$1: ')
    .replace(/(\p{L}{2})\((?=\p{L}{2}|\d)/gu, '$1 (')
    .replace(/(\((?:\d+|[^()]{2,})\)|\b\d+\))(?=\p{L})/gu, '$1 ');
}

const DOUBLED_SMALL_WORD =
  /(?<![\p{L}\p{N}'-])(the|a|an|and|or|of|to|in|on|at|by|for|from|with)(?:\s+\1)+(?![\p{L}\p{N}'-])/giu;

function repairArtifacts(text: string): string {
  const spaced = text
    .replace(/\s+/g, ' ')
    .replace(/[\p{Cc}\p{Cf}]/gu, '')
    .replace(/&?\bnbsp;/gi, ' ');
  const undashed = replaceDashes(spaced);
  const tokens = undashed.split(' ').map(repairToken).join(' ');
  const punctuated = stripPointers(tokens)
    .replace(/([.;:,!?])\s*-+\s+(?=\S)/g, '$1 ')
    .replace(/([.;:!?])-(?=\p{L})/gu, '$1 ')
    .replace(/([.:;!?])\s*(?:>|\*\s|[\u2022\u00b7])\s*(?=[\p{L}\p{N}"'(])/gu, '$1 ')
    .replace(/^\s*(?:[-*>\u2022\u00b7]\s*)+(?=\S)/u, '')
    .replace(/\s+([,;:!?]|\.(?!\.))(?=\s|$)/g, '$1')
    .replace(/([,;:])(?:\s*\1)+/g, '$1')
    .replace(/(?<!\.)\.\s?\.(?!\.)/g, '.')
    .replace(DOUBLED_SMALL_WORD, '$1');
  return dropFormSentences(punctuated)
    .replace(/\s+/g, ' ')
    .replace(/^[\s,;:.)-]+/, '')
    .replace(/[\s,;:&(-]+$/, '');
}

// ---------------------------------------------------------------------------
// Usable or not
// ---------------------------------------------------------------------------

/** Answers that report nothing. Each runs against the text in lower case with punctuation gone. */
const NON_ANSWERS = [
  /^see(?: \S+){0,3}? (?:sch|sched|schedule|statement|stmt|attached|attachment|attchd|above|below|part|form|page|line|note|exhibit|appendix|addendum|website)\b/,
  /^(?:please see|refer to|as described|described (?:above|below|in)|continued on|same as)\b/,
  /^schedule [o0]\b/,
  /^(?:n a|na|nil|none|nothing|not applicable|not available)(?: (?:during|for|in|this|at|to|reported|applicable)\b.*)?$/,
  /^no (?:activit(?:y|ies)|programs?|operations?|grants?|significant|services)\b/,
  /^there (?:are|were|was|is) no\b.*\b(?:activit|program|service|operation)/,
  /^(?:(?:the )?(?:organization|corporation|entity|foundation|association) )?(?:(?:is|was|has been|remained|currently) )*inactive\b/,
  // "We did not have any programs since this was our first year."
  /^(?:\S+ ){0,5}?(?:did not|didn t|has not|have not|had not)(?: yet)? (?:have|hold|conduct|run|operate|offer|perform|carry on|engage in)(?: any)?(?: \S+)? (?:programs?|activit(?:y|ies)|services?|operations?)\b(?! (?:other|except|but|besides|outside|beyond)\b)(?: \S+){0,12}$/,
  // "The Echo Society had no program service in 2025."
  /^(?:\S+ ){0,5}?(?:had|has|have) no (?:\S+ )?(?:programs?|activit(?:y|ies)|services?|operations?)\b(?! (?:other|except|but|besides|outside|beyond)\b)(?: \S+){0,12}$/,
  // "Organization was formed in November. There was no activity during the remainder of the year."
  /^(?:\S+ ){0,12}there (?:was|were) no (?:program )?activit(?:y|ies)\b(?: \S+){0,14}$/,
  // What is left of "For a description of the mission see Schedule O" once the pointer is gone.
  /^for (?:a |an |the |more )?(?:description|details?|explanation) of\b/,
];

/** Words that say what kind of filer this is and nothing about what it does. */
const GENERIC_WORDS = new Set([
  'activities',
  'activity',
  'additional',
  'administration',
  'administrative',
  'aid',
  'all',
  'assistance',
  'benefit',
  'benevolent',
  'charitable',
  'charities',
  'charity',
  'civic',
  'community',
  'contract',
  'contributions',
  'costs',
  'cultural',
  'described',
  'donations',
  'education',
  'educational',
  'equipment',
  'exempt',
  'expense',
  'expenses',
  'fees',
  'fraternal',
  'fundraising',
  'general',
  'giving',
  'grants',
  'humanitarian',
  'insurance',
  'literary',
  'merchant',
  'miscellaneous',
  'mutual',
  'non',
  'nonprofit',
  'operating',
  'operational',
  'organization',
  'organizations',
  'other',
  'philanthropic',
  'philanthropy',
  'profit',
  'program',
  'programming',
  'programs',
  'provide',
  'provides',
  'providing',
  'public',
  'purpose',
  'purposes',
  'recreation',
  'recreational',
  'religion',
  'religious',
  'scientific',
  'service',
  'services',
  'social',
  'supplies',
  'support',
  'various',
  'welfare',
]);

const CONNECTOR_WORDS = new Set(['a', 'and', 'for', 'of', 'or', 'the', 'to']);

/** "Charitable", "Educational and charitable", "Other program services". */
function isGenericPurpose(plain: string): boolean {
  const words = plain.split(' ').filter((word) => !CONNECTOR_WORDS.has(word));
  return words.length <= 3 && words.every((word) => GENERIC_WORDS.has(word));
}

/**
 * False for a blank, a non-answer, a pointer elsewhere, a number, or a generic purpose of up to
 * three words.
 */
export function isUsableFiledText(text: string | null | undefined): boolean {
  if (!text) return false;
  const stated = repairArtifacts(text);
  if ((stated.match(LETTER)?.length ?? 0) < MIN_USABLE_LETTERS) return false;
  const plain = stated
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
  return !NON_ANSWERS.some((pattern) => pattern.test(plain)) && !isGenericPurpose(plain);
}

// ---------------------------------------------------------------------------
// Sentence ends
// ---------------------------------------------------------------------------

/** Abbreviations always followed by more of the same sentence. */
const NEVER_ENDS_SENTENCE = new Set([
  'apr',
  'approx',
  'aug',
  'capt',
  'cf',
  'col',
  'dec',
  'dr',
  'e.g',
  'feb',
  'fr',
  'ft',
  'gen',
  'gov',
  'hon',
  'i.e',
  'jan',
  'lt',
  'messrs',
  'mr',
  'mrs',
  'ms',
  'mt',
  'nos',
  'nov',
  'oct',
  'pres',
  'prof',
  'rep',
  'rev',
  'sch',
  'sched',
  'sen',
  'sep',
  'sept',
  'sgt',
  'st',
  'vs',
  // States. The ones that spell an English word (Ill., Mass., Wash.) can still end a sentence.
  'ala',
  'ariz',
  'calif',
  'colo',
  'conn',
  'fla',
  'kan',
  'mich',
  'minn',
  'mont',
  'nebr',
  'nev',
  'okla',
  'penn',
  'tenn',
  'tex',
  'wis',
  'wyo',
]);

/** Abbreviations that end a sentence only when the next word plainly starts one. */
const SOMETIMES_ENDS_SENTENCE = new Set([
  'assn',
  'ave',
  'blvd',
  'ca',
  'co',
  'corp',
  'etc',
  'inc',
  'jr',
  'llc',
  'ln',
  'lp',
  'ltd',
  'no',
  'pt',
  'rd',
  'sr',
]);

const SENTENCE_OPENERS =
  /^["'([]*(?:a|additional|all|also|an|during|each|he|her|his|in \d|it|its|many|most|our|she|since|some|the|their|there|these|they|this|those|we|when)\b/i;

/** "Ventura Co." is the county, where "Acme Co." can close a sentence. */
const COUNTY_ABBREVIATION =
  /\b(?:ventura|los angeles|santa barbara|san luis obispo|orange|kern)\s+co$/i;

/** A letter that closes a reference to the form is no initial: "line 1b." or "Schedule O." */
const FORM_REFERENCE_END = /(?:\bsch(?:edule|ed)?\.?\s*\.?\s*[a-z0]|\d\p{L})$/iu;

/**
 * Whether the mark at this index really ends a sentence. Periods after initials and abbreviations
 * mostly do not, and "no period" is the safer guess because a wrong one starts a capital mid-name.
 */
function endsSentence(text: string, index: number): boolean {
  if (text[index] !== '.') return true;
  const before = text.slice(Math.max(0, index - 20), index);
  const word = /[\p{L}.]*$/u.exec(before)?.[0].toLowerCase();
  if (!word) return true;
  if (NEVER_ENDS_SENTENCE.has(word) || COUNTY_ABBREVIATION.test(before)) return false;
  const initialism = word.includes('.');
  if (!initialism && !SOMETIMES_ENDS_SENTENCE.has(word)) {
    return word.length > 1 || FORM_REFERENCE_END.test(before);
  }
  return SENTENCE_OPENERS.test(text.slice(index + 1, index + 40).trimStart());
}

/** A period with a list number straight after it still closes its own sentence: "needs.3. To". */
const SENTENCE_MARK = /[.!?](?=["')\]\u201d\u2019]*(?:\s|$))|(?<![\d.])\.(?=\d{1,2}[.)]\s)/g;

/** "1." or "needs.3." at the head of a list item is not a sentence, but "$3.50." can be. */
const LIST_NUMBER = /(?:^|\s|\D\.)\d{1,2}$/;
const FORM_LINE_NUMBER = /\b(?:lines?|pages?)\s*\d{1,2}$/i;

function* sentenceEnds(text: string): Generator<number> {
  for (const match of text.matchAll(SENTENCE_MARK)) {
    const before = text.slice(Math.max(0, match.index - 12), match.index);
    if (LIST_NUMBER.test(before) && !FORM_LINE_NUMBER.test(before)) continue;
    if (!endsSentence(text, match.index)) continue;
    const closers = /^["')\]\u201d\u2019]*/.exec(text.slice(match.index + 1, match.index + 6));
    yield match.index + 1 + (closers?.[0].length ?? 0);
  }
}

/** The index just past the last sentence in the first `limit` characters, or -1 when none ends. */
export function lastSentenceEnd(text: string, limit: number): number {
  let last = -1;
  for (const end of sentenceEnds(text)) {
    if (end > limit) break;
    last = end;
  }
  return last;
}

function sentences(text: string): string[] {
  const pieces: string[] = [];
  let start = 0;
  for (const end of sentenceEnds(text)) {
    pieces.push(text.slice(start, end));
    start = end;
  }
  return [...pieces, text.slice(start)];
}

// ---------------------------------------------------------------------------
// Case
// ---------------------------------------------------------------------------

function uppercaseShare(text: string): number {
  const letters = text.match(LETTER)?.length ?? 0;
  return letters === 0 ? 0 : (text.match(UPPER_LETTER)?.length ?? 0) / letters;
}

function isShouting(text: string): boolean {
  return (
    (text.match(LETTER)?.length ?? 0) >= SHOUTING_MIN_LETTERS &&
    uppercaseShare(text) >= SHOUTING_SHARE
  );
}

function capitalLetter(letter: string): string {
  const upper = letter.toUpperCase();
  return upper.length === letter.length && upper.toLowerCase() === letter ? upper : letter;
}

/** The found text with the capitals of `model`, which spells the same letters. */
function copyCase(found: string, model: string): string {
  const letters = model.match(LETTER) ?? [];
  let next = 0;
  return found.replace(LETTER, (letter) => {
    const wanted = letters[next];
    next += 1;
    return wanted !== undefined && wanted.toLowerCase() === letter.toLowerCase() ? wanted : letter;
  });
}

function escapeForPattern(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Multi-word names first, so "Boy Scouts of America" wins over "America". */
function compileNames(names: readonly string[]): {
  pattern: RegExp;
  spelling: Map<string, string>;
} {
  const spelling = new Map(names.map((name) => [name.toLowerCase(), name]));
  const longestFirst = [...spelling.keys()].sort((a, b) => b.length - a.length);
  const alternatives = longestFirst.map((name) =>
    escapeForPattern(name).replace(/ /g, String.raw`\s+`),
  );
  return {
    pattern: new RegExp(`${NOT_INSIDE_WORD}(?:${alternatives.join('|')})${WORD_ENDS}`, 'gu'),
    spelling,
  };
}

const KNOWN_NAMES = compileNames([...PROPER_NOUNS, ...ACRONYMS]);

/** Letters joined by periods are initials, as in U.S. and H.O.P.E., but for a few set in lower case. */
const LOWER_CASE_INITIALS = new Set(['a.k.a.', 'a.m.', 'd.b.a.', 'e.g.', 'f.g.', 'i.e.', 'p.m.']);

function restoreInitials(text: string): string {
  return text.replace(/(?<![\p{L}\p{N}.])(?:\p{Ll}\.){2,}/gu, (found) =>
    LOWER_CASE_INITIALS.has(found) ? found : found.toUpperCase(),
  );
}

/** Letters between periods are a web address or a garbled word: "www.ymca.org", "ac.vi.es". */
function isBetweenPeriods(whole: string, offset: number, length: number): boolean {
  return (
    /\p{L}\.$/u.test(whole.slice(Math.max(0, offset - 3), offset)) &&
    /^\.\p{L}/u.test(whole.slice(offset + length, offset + length + 3))
  );
}

function restoreKnownNames(lowered: string): string {
  return lowered.replace(KNOWN_NAMES.pattern, (found, offset: number, whole: string) => {
    if (isBetweenPeriods(whole, offset, found.length)) return found;
    const model = KNOWN_NAMES.spelling.get(found.replace(/\s+/g, ' '));
    return model ? copyCase(found, model) : found;
  });
}

function restoreContextualNames(text: string): string {
  return CONTEXTUAL_NAMES.reduce(
    (out, { name, where }) => out.replace(where, (found) => copyCase(found, name)),
    text,
  );
}

const LEGAL_SUFFIX = /[\s,]+(?:inc|incorporated|llc|ltd|limited|corp|corporation|lp)\.?$/i;
const DANGLING_END = /[\s,&-]+(?:(?:of|and|for|the|in|at)\b)?$/i;
const LEADING_THE = /^the\s+/i;

/** The ways a filing writes its own name: with or without "The", "Inc" and a cut-off tail. */
function orgNameForms(orgName: string): string[] {
  const written = orgName.replace(/\s+/g, ' ').trim();
  if (!written) return [];
  const name = uppercaseShare(written) >= SHOUTING_SHARE ? displayName(written) : written;
  const forms = new Set([name]);
  for (const form of [...forms]) forms.add(form.replace(DANGLING_END, ''));
  for (const form of [...forms]) forms.add(form.replace(LEGAL_SUFFIX, ''));
  for (const form of [...forms]) forms.add(form.replace(LEADING_THE, ''));
  return [...forms].filter(Boolean).sort((a, b) => b.length - a.length);
}

function restoreOrgName(text: string, orgName: string): string {
  return orgNameForms(orgName).reduce((out, form) => {
    const words = form.split(' ').map((word) => word.replace(/^[,.]+|[,.]+$/g, ''));
    const source = words
      .map((word) => {
        if (word === '&' || /^and$/i.test(word)) return '(?:&|and)';
        return escapeForPattern(word.toLowerCase()).replace(/'/g, '').replace(/s$/, "'?s");
      })
      .join(String.raw`[\s,]+`);
    const pattern = new RegExp(`${NOT_INSIDE_WORD}${source}${WORD_ENDS}`, 'giu');
    return out.replace(pattern, (found) => {
      let index = 0;
      return found.replace(/[^\s,]+/g, (word) => {
        const model = words[index];
        index += 1;
        // The Directory writes "Ci University". A capital the name lists already set stays.
        return model && word === word.toLowerCase() ? copyCase(word, model) : word;
      });
    });
  }, text);
}

/** Common words a filer also puts in parentheses, which are not acronyms however they are cased. */
const PARENTHESIZED_WORDS = new Set([
  'also',
  'and',
  'author',
  'authors',
  'board',
  'congressman',
  'continued',
  'etc',
  'new',
  'note',
  'only',
  'or',
  'percussion',
  'piano',
  'producer',
  'see',
  'soccer',
  'the',
  'unpaid',
  'veterans',
  'viola',
]);

const LISTED_ACRONYMS = new Set(ACRONYMS.map((name) => name.toLowerCase()));

/** Short all-caps words the original wrote in parentheses, such as (TOLF). */
function definedAcronyms(original: string): string[] {
  const found = original.matchAll(/\(\s*["']?([\p{Lu}\p{N}&-]{2,})["']?\s*\)/gu);
  return [...found]
    .map((match) => match[1])
    .filter(
      (word) =>
        word.length <= DEFINED_ACRONYM_MAX &&
        (word.match(LETTER)?.length ?? 0) >= 2 &&
        !PARENTHESIZED_WORDS.has(word.toLowerCase()) &&
        // The list knows the plurals: (LMFTS) is written LMFTs.
        !LISTED_ACRONYMS.has(word.toLowerCase()),
    );
}

function restoreDefinedAcronyms(text: string, acronyms: readonly string[]): string {
  if (acronyms.length === 0) return text;
  const alternatives = acronyms.map((word) => escapeForPattern(word.toLowerCase())).join('|');
  const pattern = new RegExp(`${NOT_INSIDE_WORD}(?:${alternatives})${WORD_ENDS}`, 'giu');
  return text.replace(pattern, (found) => found.toUpperCase());
}

/** Spelled-out abbreviations with no vowel that still read as words. */
const VOWELLESS_WORDS = new Set([
  'bldg',
  'cm',
  'ct',
  'dept',
  'fdn',
  'fnd',
  'ft',
  'govt',
  'hr',
  'hrs',
  'kg',
  'km',
  'lb',
  'lbs',
  'mgmt',
  'mgr',
  'mm',
  'ml',
  'nd',
  'oz',
  'pg',
  'pm',
  'pp',
  'pt',
  'pts',
  'qt',
  'rd',
  'sq',
  'st',
  'svc',
  'svcs',
  'th',
  'tsp',
  'vs',
  'wk',
  'wks',
  'www',
]);

/** A word with no vowel is an acronym. Y counts as a vowel, so "my" and "sky" stay words. */
function restoreVowellessWords(text: string): string {
  return text.replace(
    /(?<![\p{L}\p{N}'\u2019.-])[b-df-hj-np-tv-xz]{2,}(?![\p{L}\p{N}])/gu,
    (word) => (VOWELLESS_WORDS.has(word) ? word : word.toUpperCase()),
  );
}

function capitalizeSentenceStarts(text: string): string {
  const opener = /^([\s"'\u201c\u2018([]*)(\p{Ll})/u;
  const afterMark = /([.!?]["')\]\u201d\u2019]*\s+["'\u201c\u2018([]*)(\p{Ll})/gu;
  return text
    .replace(opener, (_, lead: string, letter: string) => `${lead}${capitalLetter(letter)}`)
    .replace(afterMark, (found, lead: string, letter: string, offset: number, whole: string) =>
      endsSentence(whole, offset) ? `${lead}${capitalLetter(letter)}` : found,
    );
}

/** The pronoun, but not "i.e." or a list item "(i)". */
function capitalizePronoun(text: string): string {
  return text.replace(/(?<![\p{L}\p{N}.'\u2019(-])i(?![\p{L}\p{N}]|\.\p{L}|\))/gu, 'I');
}

/**
 * All-caps text in sentence case, with names and acronyms restored. Only letter case changes:
 * output.toLowerCase() always equals input.toLowerCase(). Text that is not shouting comes back as
 * it arrived, because a filer who wrote mixed case already chose its capitals.
 */
export function restoreCase(text: string, options: { orgName: string }): string {
  if (!isShouting(text)) return text;
  const lowered = text.toLowerCase();
  // Names first, because the lists match lower case and hold initials: "P.K. Shah".
  const named = restoreInitials(restoreKnownNames(restoreContextualNames(lowered)));
  const withOrg = restoreOrgName(named, options.orgName);
  const withAcronyms = restoreDefinedAcronyms(
    restoreVowellessWords(withOrg),
    definedAcronyms(text),
  );
  const restored = capitalizePronoun(capitalizeSentenceStarts(withAcronyms));
  return restored.toLowerCase() === text.toLowerCase() ? restored : text;
}

/** Filed text with its artifacts repaired and its case restored. Never reworded. */
export function cleanFiledText(text: string, options: { orgName: string }): string {
  return restoreCase(repairArtifacts(text), options);
}

// ---------------------------------------------------------------------------
// Text the filer's software cut off
// ---------------------------------------------------------------------------

/**
 * Field sizes where preparer software stopped mid-text, found by counting the county's returns
 * with no end mark. Every text of exactly 1,000 characters was cut. At the short sizes most were
 * complete, so there the last word decides.
 */
const FIELD_LIMIT_CUTS = new Set([1000]);
const SHORT_FIELD_CUTS = new Set([40, 50, 55]);

const ENDS_WITH_A_MARK = /[.!?\u2026]["')\]\u201d\u2019]*$/u;
const LAST_WORD = /[\p{L}\p{N}'\u2019-]+$/u;

/** Endings a word cut partway rarely has. "Hel", "enhancemen" and "bask" have none of them. */
const USUAL_WORD_ENDING =
  /(?:s|y|ed|ing|ion|er|or|age|ive|ic|al|ty|ment|ance|ence|ship|ure|ate|ist)$/;

/** The words filers most often end on that have no such ending. */
const COMMON_LAST_WORDS = new Set([
  'area',
  'baseball',
  'care',
  'children',
  'church',
  'club',
  'commerce',
  'district',
  'football',
  'gospel',
  'hall',
  'justice',
  'league',
  'life',
  'men',
  'museum',
  'need',
  'outreach',
  'people',
  'program',
  'rescue',
  'research',
  'respect',
  'school',
  'service',
  'sport',
  'staff',
  'support',
  'theatre',
  'women',
  'work',
  'youth',
]);

/** Words that need another after them: articles, conjunctions, prepositions and the like. */
const NEEDS_A_NEXT_WORD = new Set([
  'a',
  'across',
  'against',
  'among',
  'an',
  'and',
  'are',
  'around',
  'as',
  'at',
  'be',
  'between',
  'but',
  'by',
  'for',
  'from',
  'his',
  'in',
  'including',
  'into',
  'is',
  'its',
  'my',
  'nor',
  'of',
  'on',
  'onto',
  'or',
  'our',
  'than',
  'that',
  'the',
  'their',
  'through',
  'to',
  'toward',
  'towards',
  'upon',
  'via',
  'was',
  'were',
  'which',
  'who',
  'whose',
  'with',
  'within',
  'your',
]);

/** "The communities we live in" is finished, even though "in" usually wants a noun after it. */
const STRANDED_PREPOSITION =
  /\b(?:we|they|you|who)(?:\s+[\p{L}'\u2019]+){1,2}\s+(?:in|on|for|with|to|of|at|by|from)$/iu;

/** In capitals it is a state or a grade: "Portland, OR", "Division A". */
function needsNextWord(word: string): boolean {
  return word !== word.toUpperCase() && NEEDS_A_NEXT_WORD.has(word.toLowerCase());
}

function readsAsFinished(word: string): boolean {
  const lower = word.toLowerCase();
  return (
    /\d/.test(word) ||
    USUAL_WORD_ENDING.test(lower) ||
    COMMON_LAST_WORDS.has(lower) ||
    KNOWN_NAMES.spelling.has(lower)
  );
}

function stoppedMidWord(filed: string, lastWord: string): boolean {
  if (!/[\p{L}\p{N}]$/u.test(filed)) return false;
  if (FIELD_LIMIT_CUTS.has(filed.length)) return true;
  return SHORT_FIELD_CUTS.has(filed.length) && !readsAsFinished(lastWord);
}

/**
 * Cleaned text with the filer's software cut made plain: trimmed to its last whole word that can
 * end a thought, with an ellipsis. `filed` is the same text as it was filed, whose length is the
 * evidence. A text with an end mark, or a finished last word, comes back untouched.
 */
export function closeCutOffText(cleaned: string, filed: string): string {
  const last = LAST_WORD.exec(cleaned)?.[0];
  if (!last) return cleaned;
  const midWord = stoppedMidWord(filed.trim(), last);
  if (!midWord && (!needsNextWord(last) || STRANDED_PREPOSITION.test(cleaned))) return cleaned;

  let kept = midWord ? cleaned.slice(0, -last.length) : cleaned;
  for (;;) {
    kept = kept.replace(/[\s,;:&/(-]+$/u, '');
    const word = LAST_WORD.exec(kept)?.[0];
    if (!word || !needsNextWord(word)) break;
    kept = kept.slice(0, -word.length);
  }
  if (!kept) return cleaned;
  return ENDS_WITH_A_MARK.test(kept) ? kept : `${kept}\u2026`;
}
