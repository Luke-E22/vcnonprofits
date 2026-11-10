// Derive Donor Match data from what an organization says it does: its name, its filed mission
// and its program descriptions. The NTEE letter alone (SPEC 6.4) gives every organization in a
// group the same vector, so donors see long runs of exact ties. Rules only, no model, no network:
// the same text always gives the same vector, and every weight traces back to a phrase in
// classify-lexicon.ts.
//
// The caller decides whether a result may be written. Founding partners and member-edited vectors
// are its job, not this module's.

import { CAUSE_KEYS, type CauseKey } from '@/data/cause-areas';
import {
  BENEFICIARY_LEXICON,
  BLOCKED_PHRASES,
  CAUSE_BLOCKED_PHRASES,
  CAUSE_LEXICON,
  CONTEXT_WORDS,
  DEFINING_NAMES,
  GIVING_LEXICON,
  HORIZON_LEXICON,
  type ContextWord,
  type LexiconTier,
  type TieredPhrases,
} from './classify-lexicon';
import { CAUSE_AREA_MIN_WEIGHT } from './vectors';
import {
  BENEFICIARY_KEYS,
  clamp01,
  DIMENSION_KEYS,
  HORIZON_KEYS,
  normalizeVector,
  SIZE_KEYS,
  type DimensionKey,
  type MatchVector,
} from './types';

export interface ClassifiedText {
  vector: MatchVector;
  causeAreas: CauseKey[];
  /** Points behind the strongest cause, not counting weak words. For review; never shown. */
  evidence: number;
}

export interface ClassificationInput {
  name: string;
  mission: string | null;
  programs: readonly string[];
  seed: MatchVector;
}

const FIELD_WEIGHT = { name: 3, mission: 2, programs: 1 } as const;
type FieldName = keyof typeof FIELD_WEIGHT;

const TIER_POINTS: Readonly<Record<LexiconTier, number>> = { strong: 3, medium: 2, weak: 0.5 };

/**
 * Program lines count in full up to this many points for one cause, then at a quarter. A long
 * program list names every grantee and activity, so it can confirm what the name and mission say
 * but not drown them out.
 */
const PROGRAMS_FULL_POINTS = 9;
const PROGRAMS_EXTRA_RATE = 0.25;

/** The NTEE seed's share of a cause weight. It settles near-ties and never adds a cause itself. */
const SEED_PRIOR = 0.15;
/** Weaker causes under this share of the strongest are dropped. SPEC 6.4's smallest is 0.3. */
const CAUSE_FLOOR = 0.3;
/** The largest SPEC 6.4 vector, New West Symphony, has four causes. */
const MAX_CAUSES = 4;
const MAX_CAUSE_AREAS = 3;
/** How far a defining name puts its cause ahead of whatever else the text added up to. */
const DEFINING_MARGIN = 1.1;

/** Solid points the strongest cause needs: a strong program phrase or a medium mission one. */
const MIN_EVIDENCE = 3;
/** To overturn an IRS category that names a cause: a strong phrase in the mission. */
const MIN_EVIDENCE_AGAINST_SEED = 6;

/** Beneficiary and horizon values from text top out here, the highest SPEC 6.4 seeds them with. */
const GROUP_TOP = 0.9;
const GROUP_FLOOR = 0.3;
const MIN_GROUP_EVIDENCE = 3;

/** How far each point of evidence lifts giving.time or giving.events, and where the lift stops. */
const GIVING_STEP = 0.05;
const GIVING_MAX = 0.9;

const SEED_TOLERANCE = 0.001;

// Ends a phrase at punctuation: "provide food. Bank accounts" is not a food bank.
const BREAK_TOKEN = '|';

function tokenize(text: string): string[] {
  return text
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/['`\u2018\u2019]/g, '')
    .replace(/&/g, ' and ')
    .replace(/[.,;:!?()[\]{}"\u201c\u201d]+/g, ` ${BREAK_TOKEN} `)
    .replace(/[^a-z0-9|]+/g, ' ')
    .split(' ')
    .filter(Boolean);
}

/** Every spelling of a lexicon phrase: "school(s)" is "school" and "schools". */
function expandPhrase(phrase: string): string[] {
  let variants = [''];
  for (const word of phrase.split(' ')) {
    const optional = /^(.*)\((\w+)\)$/.exec(word);
    const forms = optional ? [optional[1]!, `${optional[1]!}${optional[2]!}`] : [word];
    variants = variants.flatMap((prefix) =>
      forms.map((form) => (prefix ? `${prefix} ${form}` : form)),
    );
  }
  return variants;
}

interface Signal<K extends string> {
  key: K;
  tier: LexiconTier;
}

interface LexiconEntry<K extends string> {
  /** The phrase as the lexicon writes it, so "school" and "schools" count once. */
  id: string;
  tokens: readonly string[];
  signals: Signal<K>[];
  context?: ContextWord;
}

type Scanner<K extends string> = ReadonlyMap<string, readonly LexiconEntry<K>[]>;

function buildScanner<K extends string>(
  lexicon: Readonly<Record<K, TieredPhrases>>,
  blocked: readonly string[],
  contextWords: readonly ContextWord[] = [],
): Scanner<K> {
  const byPhrase = new Map<string, LexiconEntry<K>>();
  const entryFor = (id: string, spelling: string): LexiconEntry<K> => {
    let entry = byPhrase.get(spelling);
    if (!entry) {
      entry = { id, tokens: spelling.split(' '), signals: [] };
      byPhrase.set(spelling, entry);
    }
    return entry;
  };
  for (const key of Object.keys(lexicon) as K[]) {
    for (const tier of ['strong', 'medium', 'weak'] as const) {
      for (const phrase of lexicon[key][tier] ?? []) {
        for (const spelling of expandPhrase(phrase)) {
          const entry = entryFor(phrase, spelling);
          // A phrase listed at two tiers of one key counts at the stronger, listed first.
          if (!entry.signals.some((signal) => signal.key === key))
            entry.signals.push({ key, tier });
        }
      }
    }
  }
  for (const word of contextWords) {
    for (const phrase of word.phrases) {
      for (const spelling of expandPhrase(phrase)) entryFor(phrase, spelling).context = word;
    }
  }
  for (const phrase of blocked) {
    for (const spelling of expandPhrase(phrase)) {
      const entry = entryFor(phrase, spelling);
      entry.signals = [];
      delete entry.context;
    }
  }
  const scanner = new Map<string, LexiconEntry<K>[]>();
  for (const entry of byPhrase.values()) {
    const bucket = scanner.get(entry.tokens[0]!) ?? [];
    bucket.push(entry);
    scanner.set(entry.tokens[0]!, bucket);
  }
  // Longest first, so "animal shelter" is read before "shelter" gets a chance.
  for (const bucket of scanner.values()) bucket.sort((a, b) => b.tokens.length - a.tokens.length);
  return scanner;
}

const CAUSE_SCANNER = buildScanner<CauseKey>(
  CAUSE_LEXICON,
  [...BLOCKED_PHRASES, ...CAUSE_BLOCKED_PHRASES],
  CONTEXT_WORDS,
);
const BENEFICIARY_SCANNER = buildScanner(BENEFICIARY_LEXICON, BLOCKED_PHRASES);
const HORIZON_SCANNER = buildScanner(HORIZON_LEXICON, BLOCKED_PHRASES);
const GIVING_SCANNER = buildScanner(GIVING_LEXICON, BLOCKED_PHRASES);

const DEFINING_SCANNER = buildScanner<CauseKey>(
  Object.fromEntries(
    CAUSE_KEYS.map((key) => [key, { strong: DEFINING_NAMES[key] ?? [] }]),
  ) as Record<CauseKey, TieredPhrases>,
  [],
);

function definingCauseOf(name: string): CauseKey | null {
  for (const entry of scan(tokenize(name), DEFINING_SCANNER).values()) {
    if (entry.signals[0]) return entry.signals[0].key;
  }
  return null;
}

/** Each phrase once per field: a program that repeats "students" twenty times says it once. */
function scan<K extends string>(
  tokens: readonly string[],
  scanner: Scanner<K>,
): Map<string, LexiconEntry<K>> {
  const hits = new Map<string, LexiconEntry<K>>();
  let index = 0;
  while (index < tokens.length) {
    const entry = scanner
      .get(tokens[index]!)
      ?.find((candidate) =>
        candidate.tokens.every((token, offset) => tokens[index + offset] === token),
      );
    if (entry) hits.set(entry.id, entry);
    index += entry ? entry.tokens.length : 1;
  }
  return hits;
}

interface Field {
  name: FieldName;
  tokens: string[];
}

function fieldsOf(input: Pick<ClassificationInput, 'name' | 'mission' | 'programs'>): Field[] {
  return [
    { name: 'name', tokens: tokenize(input.name) },
    { name: 'mission', tokens: tokenize(input.mission ?? '') },
    { name: 'programs', tokens: tokenize(input.programs.join(' . ')) },
  ];
}

interface Points<K extends string> {
  solid: Partial<Record<K, number>>;
  weak: Partial<Record<K, number>>;
  /** How many strong and medium phrases made up the solid points. */
  strongHits: Partial<Record<K, number>>;
  mediumHits: Partial<Record<K, number>>;
  /** The medium phrases that came from the name, which is where place names and surnames live. */
  mediumNameHits: Partial<Record<K, number>>;
}

function emptyPoints<K extends string>(): Points<K> {
  return { solid: {}, weak: {}, strongHits: {}, mediumHits: {}, mediumNameHits: {} };
}

function addPoints<K extends string>(
  points: Points<K>,
  key: K,
  tier: LexiconTier,
  field: FieldName,
): void {
  const bucket = tier === 'weak' ? points.weak : points.solid;
  bucket[key] = (bucket[key] ?? 0) + TIER_POINTS[tier] * FIELD_WEIGHT[field];
  if (tier === 'strong') points.strongHits[key] = (points.strongHits[key] ?? 0) + 1;
  if (tier === 'medium') {
    points.mediumHits[key] = (points.mediumHits[key] ?? 0) + 1;
    if (field === 'name') points.mediumNameHits[key] = (points.mediumNameHits[key] ?? 0) + 1;
  }
}

function tally<K extends string>(fields: readonly Field[], scanner: Scanner<K>): Points<K> {
  const points = emptyPoints<K>();
  for (const field of fields) {
    for (const entry of scan(field.tokens, scanner).values()) {
      for (const { key, tier } of entry.signals) addPoints(points, key, tier, field.name);
    }
  }
  return points;
}

function softCapped(points: number): number {
  if (points <= PROGRAMS_FULL_POINTS) return points;
  return PROGRAMS_FULL_POINTS + (points - PROGRAMS_FULL_POINTS) * PROGRAMS_EXTRA_RATE;
}

/** Cause points. Context words wait until the plain phrases have said what the text is about. */
function tallyCauses(fields: readonly Field[]): Points<CauseKey> {
  const headline = emptyPoints<CauseKey>();
  const programs = emptyPoints<CauseKey>();
  const bucketFor = (field: FieldName) => (field === 'programs' ? programs : headline);
  const deferred: { word: ContextWord; field: FieldName }[] = [];
  for (const field of fields) {
    for (const entry of scan(field.tokens, CAUSE_SCANNER).values()) {
      if (entry.context) deferred.push({ word: entry.context, field: field.name });
      for (const { key, tier } of entry.signals) {
        addPoints(bucketFor(field.name), key, tier, field.name);
      }
    }
  }
  const settled = new Map(
    CAUSE_KEYS.map((key) => [key, (headline.solid[key] ?? 0) + (programs.solid[key] ?? 0)]),
  );
  const settledTop = Math.max(...settled.values());
  for (const { word, field } of deferred) {
    const meaning = word.when.find(({ cause, leads }) => {
      const evidence = settled.get(cause) ?? 0;
      return evidence > 0 && (!leads || evidence === settledTop);
    });
    const resolved = meaning ?? word.otherwise;
    if (resolved) addPoints(bucketFor(field), resolved.cause, resolved.tier, field);
  }
  for (const key of CAUSE_KEYS) {
    const solid = softCapped(programs.solid[key] ?? 0);
    const weak = softCapped(programs.weak[key] ?? 0);
    if (solid > 0) headline.solid[key] = (headline.solid[key] ?? 0) + solid;
    if (weak > 0) headline.weak[key] = (headline.weak[key] ?? 0) + weak;
    headline.strongHits[key] = (headline.strongHits[key] ?? 0) + (programs.strongHits[key] ?? 0);
    headline.mediumHits[key] = (headline.mediumHits[key] ?? 0) + (programs.mediumHits[key] ?? 0);
    headline.mediumNameHits[key] =
      (headline.mediumNameHits[key] ?? 0) + (programs.mediumNameHits[key] ?? 0);
  }
  return headline;
}

function round2(value: number): number {
  return Math.round(clamp01(value) * 100) / 100;
}

function causeDimension(key: CauseKey): `cause.${CauseKey}` {
  return `cause.${key}`;
}

function strongestSeedCause(seed: MatchVector): { key: CauseKey | null; weight: number } {
  let best: { key: CauseKey | null; weight: number } = { key: null, weight: 0 };
  for (const key of CAUSE_KEYS) {
    const weight = seed[causeDimension(key)];
    if (weight > best.weight) best = { key, weight };
  }
  return best;
}

interface CauseWeights {
  weights: Partial<Record<CauseKey, number>>;
  primary: CauseKey;
  evidence: number;
}

function causeWeights(
  points: Points<CauseKey>,
  seed: MatchVector,
  defining: CauseKey | null,
): CauseWeights | null {
  const raw = new Map<CauseKey, number>();
  for (const key of CAUSE_KEYS) {
    const solid = points.solid[key] ?? 0;
    // A generic word speaks only for a cause with better evidence or the IRS category behind it.
    if (solid > 0 || seed[causeDimension(key)] >= CAUSE_AREA_MIN_WEIGHT) {
      raw.set(key, solid + (points.weak[key] ?? 0));
    }
  }
  const rawTop = Math.max(0, ...raw.values());
  if (rawTop === 0) return null;

  const blended = new Map<CauseKey, number>();
  for (const key of CAUSE_KEYS) {
    const share = (raw.get(key) ?? 0) / rawTop;
    const value = (1 - SEED_PRIOR) * share + SEED_PRIOR * seed[causeDimension(key)];
    if (raw.has(key)) blended.set(key, value);
  }
  if (defining) {
    const ahead = Math.max(...blended.values()) * DEFINING_MARGIN;
    blended.set(defining, ahead);
  }
  const blendedTop = Math.max(...blended.values());
  // CAUSE_KEYS order settles an exact tie, so the result never depends on map order.
  const primary = CAUSE_KEYS.find((key) => blended.get(key) === blendedTop)!;

  const evidence = points.solid[primary] ?? 0;
  // One medium word in the name and nothing else, usually a place or a surname, is not a reason
  // to replace anything. The same word in the mission is the filer's own description.
  const mediumHits = points.mediumHits[primary] ?? 0;
  const loneNameWord =
    (points.strongHits[primary] ?? 0) === 0 &&
    mediumHits === 1 &&
    (points.mediumNameHits[primary] ?? 0) === 1;
  const seedCause = strongestSeedCause(seed);
  const required =
    seedCause.key !== primary && seedCause.weight >= CAUSE_AREA_MIN_WEIGHT
      ? MIN_EVIDENCE_AGAINST_SEED
      : MIN_EVIDENCE;
  if (loneNameWord || evidence < required) return null;

  const kept = [...blended.entries()]
    .map(([key, value]) => ({ key, weight: value / blendedTop }))
    .filter(({ weight }) => weight >= CAUSE_FLOOR)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, MAX_CAUSES);

  const weights: Partial<Record<CauseKey, number>> = {};
  for (const { key, weight } of kept) weights[key] = round2(weight);
  return { weights, primary, evidence: Math.round(evidence * 100) / 100 };
}

/** A beneficiary or horizon group from text, or null when the text has no signal for it. */
function groupFromText<K extends DimensionKey>(
  keys: readonly K[],
  points: Points<K>,
): Partial<Record<K, number>> | null {
  const totals = keys.map((key) => {
    const solid = points.solid[key] ?? 0;
    return solid > 0 ? solid + (points.weak[key] ?? 0) : 0;
  });
  const solidTop = Math.max(0, ...keys.map((key) => points.solid[key] ?? 0));
  if (solidTop < MIN_GROUP_EVIDENCE) return null;
  const top = Math.max(...totals);
  const values: Partial<Record<K, number>> = {};
  keys.forEach((key, index) => {
    const share = totals[index]! / top;
    values[key] = share >= GROUP_FLOOR ? round2(share * GROUP_TOP) : 0;
  });
  return values;
}

function raisedGiving(base: number, points: number): number {
  if (points <= 0) return base;
  return round2(Math.max(base, Math.min(GIVING_MAX, base + points * GIVING_STEP)));
}

/** Null when the text says too little to beat the IRS category; the organization keeps its seed. */
export function classifyOrganizationText(input: ClassificationInput): ClassifiedText | null {
  const { seed } = input;
  const fields = fieldsOf(input);
  const causes = causeWeights(tallyCauses(fields), seed, definingCauseOf(input.name));
  if (!causes) return null;

  const vector: MatchVector = { ...seed };
  for (const key of CAUSE_KEYS) vector[causeDimension(key)] = causes.weights[key] ?? 0;

  const beneficiaryPoints = tally(fields, BENEFICIARY_SCANNER);
  // In an animal organization's filing, "seniors" are older dogs and cats.
  if (causes.primary === 'animals') delete beneficiaryPoints.solid['beneficiary.seniors'];
  const beneficiaries = groupFromText(BENEFICIARY_KEYS, beneficiaryPoints);
  if (beneficiaries) Object.assign(vector, beneficiaries);
  const horizons = groupFromText(HORIZON_KEYS, tally(fields, HORIZON_SCANNER));
  if (horizons) Object.assign(vector, horizons);

  const giving = tally(fields, GIVING_SCANNER);
  vector['giving.money'] = 1;
  vector['giving.time'] = raisedGiving(seed['giving.time'], giving.solid['giving.time'] ?? 0);
  vector['giving.events'] = raisedGiving(seed['giving.events'], giving.solid['giving.events'] ?? 0);

  for (const key of DIMENSION_KEYS) vector[key] = clamp01(vector[key]);

  const causeAreas = CAUSE_KEYS.filter((key) => (causes.weights[key] ?? 0) >= CAUSE_AREA_MIN_WEIGHT)
    .sort((a, b) => causes.weights[b]! - causes.weights[a]!)
    .slice(0, MAX_CAUSE_AREAS);

  return { vector, causeAreas, evidence: causes.evidence };
}

const NON_SIZE_KEYS: readonly DimensionKey[] = DIMENSION_KEYS.filter(
  (key) => !(SIZE_KEYS as readonly DimensionKey[]).includes(key),
);

/** True when a stored vector is still the NTEE seed, ignoring size.* */
export function isSeedVector(stored: unknown, seed: MatchVector): boolean {
  if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return false;
  const vector = normalizeVector(stored);
  return NON_SIZE_KEYS.every((key) => Math.abs(vector[key] - seed[key]) <= SEED_TOLERANCE);
}

/** One phrase that fired, for reading why an organization was classified as it was. */
export interface ClassificationHit {
  field: FieldName;
  phrase: string;
  keys: string[];
}

/** The phrases the cause scan found in each field. Nothing here affects a score. */
export function explainClassification(
  input: Pick<ClassificationInput, 'name' | 'mission' | 'programs'>,
): ClassificationHit[] {
  const hits: ClassificationHit[] = [];
  for (const field of fieldsOf(input)) {
    for (const entry of scan(field.tokens, CAUSE_SCANNER).values()) {
      if (entry.signals.length === 0 && !entry.context) continue;
      hits.push({
        field: field.name,
        phrase: entry.id,
        keys: entry.context
          ? ['context']
          : entry.signals.map((signal) => `${signal.key}:${signal.tier}`),
      });
    }
  }
  return hits;
}
