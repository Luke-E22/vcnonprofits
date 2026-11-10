// Turns a parsed return into the mission and description a profile shows, with the line that says
// which form they came from. The words are the filer's. See clean-text.ts for what cleaning does.

import {
  cleanFiledText,
  closeCutOffText,
  isUsableFiledText,
  lastSentenceEnd,
  saysSeeScheduleO,
} from './clean-text';
import type { FiledReturn, FilingForm } from './types';

export const FILED_MISSION_MAX = 500;
export const FILED_DESCRIPTION_MAX = 10_000;

const PROGRAM_MAX = 1_200;
const LISTED_PROGRAMS_MAX = 5;
const PROGRAMS_HEADING = 'Programs reported to the IRS:';

const SHORT_PHRASE_CHARACTERS = 40;
const SHORT_PHRASE_WORDS = 5;

/** "Form 990, tax year 2024", or null without a four-digit tax year. */
export function filingSourceLabel(form: FilingForm, taxYear: number | null): string | null {
  if (taxYear === null || !Number.isInteger(taxYear) || taxYear < 1000 || taxYear > 9999) {
    return null;
  }
  return `Form ${form}, tax year ${taxYear}`;
}

export interface ComposedProfileText {
  mission: string | null;
  description: string | null; // markdown
  /** The cleaned program sentences, for the classifier. */
  programs: string[];
  sourceLabel: string | null;
}

// ---------------------------------------------------------------------------
// Fitting text to a limit
// ---------------------------------------------------------------------------

/** The text inside the limit: to the last full sentence, else the last whole word and an ellipsis. */
function cutToFit(text: string, limit: number): string {
  if (text.length <= limit) return text;
  const sentenceEnd = lastSentenceEnd(text, limit);
  if (sentenceEnd > 0) return text.slice(0, sentenceEnd).trimEnd();
  const room = text.slice(0, limit - 1);
  const lastSpace = room.lastIndexOf(' ');
  const words = lastSpace > 0 ? room.slice(0, lastSpace) : room;
  return `${words.replace(/[\s,;:&.-]+$/, '')}\u2026`;
}

// ---------------------------------------------------------------------------
// Schedule O
// ---------------------------------------------------------------------------

const PART_I_OR_III_LINE_1 =
  /\b(?:part|pt\.?)\s*(i|iii|1|3)\b[\s,.:;-]*(?:line|ln\.?)s?\s*1\b(?!\s*[-\d])/i;
const NAMES_PART_III = /\b(?:part|pt\.?)\s*(?:iii|3)\b/i;
const NAMES_PURPOSE = /\bexempt\s+purpose\b|\bprimary\s+purpose\b/i;
const NAMES_MISSION = /\bmission\b/i;

/** The Schedule O entries that continue the mission lines, those naming the mission first. */
function missionEntries(filed: FiledReturn): string[] {
  const rank = (ref: string): number => {
    if (filed.form === '990') {
      if (NAMES_MISSION.test(ref)) return 0;
      const line = PART_I_OR_III_LINE_1.exec(ref);
      if (!line) return -1;
      return /^(?:iii|3)$/i.test(line[1]) ? 1 : 2;
    }
    if (NAMES_PURPOSE.test(ref) || NAMES_MISSION.test(ref)) return 0;
    return NAMES_PART_III.test(ref) ? 1 : -1;
  };
  return filed.scheduleO
    .map((entry) => ({ text: entry.text, order: rank(entry.ref) }))
    .filter((entry) => entry.order >= 0)
    .sort((a, b) => a.order - b.order)
    .map((entry) => entry.text);
}

/** Filers repeat the form's own line label at the head of the answer. */
const FORM_LABEL = new RegExp(
  [
    String.raw`^[\s|:.-]*(?:explanation[\s|:.-]+)?`,
    String.raw`(?:form\s*990(?:\s*-?\s*ez)?[\s,.:-]*)?`,
    // The boundary keeps "Participants" whole, and "Part 2 of our series" is no label.
    String.raw`(?:page\s*\d+\b(?!\s+of\b)[\s,.:-]*)?`,
    String.raw`(?:(?:part|pt\.?)\s*[ivx\d]+\b(?!\s+of\b)[\s,.:-]*)?`,
    String.raw`(?:lines?\s*\d+[a-z]?\b(?!\s+of\b)[\s,.:-]*)?`,
    String.raw`(?:program\s+service\s+accomplishments?(?:\s*\(\$[\d,.]+\))?[\s,.:-]*)?`,
    String.raw`(?:(?:(?:the\s+)?organization'?s*\s+)?(?:primary\s+)?ex[p]?e?mpt\s+purpose(?:\s+and\s+programs?)?(?![\s:-]+(?:is|of|was)\b)[\s,.:-]*)?`,
    String.raw`(?:(?:the\s+)?organization'?s*\s+purpose\s*[:-]\s*)?`,
  ].join(''),
  'i',
);

/** The answer without the form's own label. What follows a label starts the sentence. */
function withoutFormLabel(text: string): string {
  const unlabeled = text.replace(FORM_LABEL, '');
  return unlabeled === text ? text : unlabeled.charAt(0).toUpperCase() + unlabeled.slice(1);
}

/** A later line's note run into this one: "... PART III - LINE 28 FUNDS ARE ..." */
const NEXT_FORM_LINE = /\s(?:part|pt\.?)\s*[ivx\d]+\s*[,:-]\s*lines?\s*\d/i;

function answerOnly(entry: string): string {
  const unlabeled = entry.replace(FORM_LABEL, '');
  const next = unlabeled.search(NEXT_FORM_LINE);
  return next > 0 ? unlabeled.slice(0, next) : unlabeled;
}

function scheduleOMission(filed: FiledReturn): string | null {
  return (
    missionEntries(filed)
      .map(answerOnly)
      .find((text) => isUsableFiledText(text)) ?? null
  );
}

// ---------------------------------------------------------------------------
// Comparing text
// ---------------------------------------------------------------------------

function normalized(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function contains(outer: string, inner: string): boolean {
  return ` ${outer} `.includes(` ${inner} `);
}

function repeats(a: string, b: string): boolean {
  const first = normalized(a);
  const second = normalized(b);
  return contains(first, second) || contains(second, first);
}

/** Only for telling a real statement from a stub when the line also points to Schedule O. */
function isShortPhrase(text: string): boolean {
  return text.length < SHORT_PHRASE_CHARACTERS || text.split(/\s+/).length < SHORT_PHRASE_WORDS;
}

// ---------------------------------------------------------------------------
// Mission and programs
// ---------------------------------------------------------------------------

function missionCandidates(filed: FiledReturn): (string | null)[] {
  return filed.form === '990' ? [filed.missionText, filed.activityText] : [filed.missionText];
}

/** Cleaned, with any cut the filer's software made shown as one. */
function statementFrom(text: string, orgName: string): string {
  return closeCutOffText(cleanFiledText(text, { orgName }), text);
}

/**
 * What one mission line says once Schedule O is consulted. A line that also carries its own
 * statement keeps it, because Part III is where the filer was asked for the mission, unless the
 * statement was cut short or is only a phrase.
 */
function resolvedCandidate(candidate: string | null, filed: FiledReturn, orgName: string) {
  if (!candidate) return null;
  const unlabeled = withoutFormLabel(candidate);
  const own = isUsableFiledText(unlabeled) ? statementFrom(unlabeled, orgName) : null;
  if (!saysSeeScheduleO(candidate)) return own;
  const entry = scheduleOMission(filed);
  const resolved = entry ? statementFrom(entry, orgName) : null;
  if (!own || !resolved) return own ?? resolved;
  const continues = contains(normalized(resolved), normalized(own));
  return continues || isShortPhrase(own) ? resolved : own;
}

function bestMission(filed: FiledReturn, orgName: string): string | null {
  for (const candidate of missionCandidates(filed)) {
    const resolved = resolvedCandidate(candidate, filed, orgName);
    if (resolved) return resolved;
  }
  return null;
}

/** Usable programs in form order, cleaned, one of each. A fuller wording replaces a shorter one. */
function distinctPrograms(filed: FiledReturn, orgName: string): string[] {
  const programs: string[] = [];
  for (const filedText of filed.programTexts) {
    const text = withoutFormLabel(filedText);
    if (!isUsableFiledText(text)) continue;
    const cleaned = cleanFiledText(text, { orgName });
    const repeated = programs.findIndex((program) => repeats(program, cleaned));
    if (repeated === -1) programs.push(cleaned);
    else if (normalized(cleaned).length > normalized(programs[repeated]).length) {
      programs[repeated] = cleaned;
    }
  }
  return programs;
}

// ---------------------------------------------------------------------------
// Markdown
// ---------------------------------------------------------------------------

/** Invisible, and enough to stop GFM turning a filed address into a link. */
const WORD_JOINER = '\u2060';

/** GFM finds bare addresses after escapes are resolved, so a backslash cannot stop one. */
function breakBareAddresses(text: string): string {
  return text
    .replace(/(https?:)(\/\/)/gi, `$1${WORD_JOINER}$2`)
    .replace(/(www)(\.)/gi, `$1${WORD_JOINER}$2`)
    .replace(/@(?=[\w-]+\.)/g, `@${WORD_JOINER}`);
}

type Neighbor = 'space' | 'punctuation' | null;

function neighbor(character: string | undefined): Neighbor {
  if (character === undefined || /\s/.test(character)) return 'space';
  return /[\p{P}\p{S}]/u.test(character) ? 'punctuation' : null;
}

type Mark = '*' | '_' | '~';

const MARK_RUNS: Record<Mark, RegExp> = { '*': /\*+/g, _: /_+/g, '~': /~+/g };
const SPAN_MARKS = '*_~';

/** The flanking rule from the CommonMark spec, as the site's markdown parser applies it. */
function markSides(text: string, mark: Mark, start: number, end: number) {
  const before = neighbor(text[start - 1]);
  const after = neighbor(text[end]);
  const open =
    !after || (after === 'punctuation' && before !== null) || SPAN_MARKS.includes(text[end] ?? ' ');
  const close =
    !before ||
    (before === 'punctuation' && after !== null) ||
    SPAN_MARKS.includes(text[start - 1] ?? ' ');
  if (mark !== '_') return { open, close };
  return { open: open && (before !== null || !close), close: close && (after !== null || !open) };
}

/**
 * Escapes a mark only where markdown would pair it, so "~125 officers" stays as filed. That takes
 * a run that can open followed by a run that can close. The site's parser strikes through a pair
 * of single tildes as well as a doubled pair.
 */
function escapePairedMarks(text: string, mark: Mark): string {
  const sidesOf = (run: string, offset: number) =>
    markSides(text, mark, offset, offset + run.length);
  let opened = false;
  let paired = false;
  for (const match of text.matchAll(MARK_RUNS[mark])) {
    const { open, close } = sidesOf(match[0], match.index);
    paired ||= opened && close;
    opened ||= open;
  }
  if (!paired) return text;
  return text.replace(MARK_RUNS[mark], (run: string, offset: number) => {
    const { open, close } = sidesOf(run, offset);
    return open || close ? run.replace(/./g, '\\$&') : run;
  });
}

/**
 * Filed text as markdown that renders as those same words, with a backslash only where markdown
 * would otherwise act, because a member who claims the profile edits this text directly.
 */
function escapeMarkdown(text: string): string {
  const unlinked = breakBareAddresses(text);
  const backslashes = unlinked.replace(/\\(?=[!-/:-@[-`{-~])/g, '\\$&');
  const unmarked = (['*', '_', '~'] as const).reduce(escapePairedMarks, backslashes);
  const uncoded =
    (unmarked.match(/`/g)?.length ?? 0) >= 2 ? unmarked.replace(/`/g, '\\$&') : unmarked;
  return uncoded
    .replace(/\](?=[([:])/g, '\\$&')
    .replace(/^\[(?=[ xX]\]\s)/, '\\$&')
    .replace(/<(?=[^\s>]*>|[a-z/!?][^>]*>)/gi, '\\$&')
    .replace(/^<(?=[a-z/!?])/i, '\\$&')
    .replace(/&(?=#?\w+;)/g, '\\&')
    .replace(/^(?:>|(?:#{1,6}|[+*-])(?=\s|$))/, '\\$&')
    .replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2')
    .replace(/^~{3,}/, (fence) => fence.replace(/~/g, '\\$&'));
}

/** Escaped text at or under `room` characters, cut before escaping so no escape is split. */
function escapedWithin(text: string, room: number): string {
  let limit = room;
  let escaped = escapeMarkdown(cutToFit(text, limit));
  while (escaped.length > room && limit > 1) {
    limit -= escaped.length - room;
    escaped = escapeMarkdown(cutToFit(text, Math.max(limit, 1)));
  }
  return escaped;
}

function composeDescription(fullMission: string | null, programs: string[]): string | null {
  const blocks: string[] = [];
  let room = FILED_DESCRIPTION_MAX;
  if (fullMission) {
    const paragraph = escapedWithin(fullMission, room);
    blocks.push(paragraph);
    room -= paragraph.length + 2;
  }

  const items: string[] = [];
  let listRoom = room - PROGRAMS_HEADING.length - 2;
  for (const program of programs.slice(0, LISTED_PROGRAMS_MAX)) {
    const item = `- ${escapeMarkdown(cutToFit(program, PROGRAM_MAX))}`;
    if (item.length + 1 > listRoom) break;
    items.push(item);
    listRoom -= item.length + 1;
  }
  if (items.length > 0) blocks.push(`${PROGRAMS_HEADING}\n\n${items.join('\n')}`);

  return blocks.length > 0 ? blocks.join('\n\n') : null;
}

// ---------------------------------------------------------------------------
// The profile
// ---------------------------------------------------------------------------

/** The public profile text a return supports. A 990-PF supplies a website and nothing else. */
export function composeProfileText(filed: FiledReturn, orgName: string): ComposedProfileText {
  const sourceLabel = filingSourceLabel(filed.form, filed.taxYear);
  if (filed.form === '990-PF') {
    return { mission: null, description: null, programs: [], sourceLabel };
  }

  const usablePrograms = distinctPrograms(filed, orgName);
  const mission = bestMission(filed, orgName);

  // A program that says more than the mission stays, even when it opens with the mission's words.
  const programs = mission
    ? usablePrograms.filter((program) => !contains(normalized(mission), normalized(program)))
    : usablePrograms;
  const shown = mission ? cutToFit(mission, FILED_MISSION_MAX) : null;
  const overflow = mission && shown !== mission ? mission : null;

  return {
    mission: shown,
    description: composeDescription(overflow, programs),
    programs,
    sourceLabel,
  };
}
