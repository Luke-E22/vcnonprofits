// The ten cause areas (SPEC 6.3). The keys are the cause.* dimensions of Donor Match; the labels are
// what the Directory, the filters and the profile pages show.

export const CAUSE_AREAS = [
  { key: 'arts_culture', label: 'Arts and culture' },
  { key: 'education', label: 'Education' },
  { key: 'youth', label: 'Youth' },
  { key: 'economic_opportunity', label: 'Economic opportunity' },
  { key: 'basic_needs', label: 'Food, housing and crisis' },
  { key: 'health', label: 'Health' },
  { key: 'environment', label: 'Environment' },
  { key: 'animals', label: 'Animals' },
  { key: 'seniors', label: 'Seniors' },
  { key: 'community_civic', label: 'Community and civic life' },
] as const;

export type CauseKey = (typeof CAUSE_AREAS)[number]['key'];
export type CauseLabel = (typeof CAUSE_AREAS)[number]['label'];

export const CAUSE_KEYS = CAUSE_AREAS.map((c) => c.key) as readonly CauseKey[];

const LABEL_BY_KEY = new Map<string, string>(CAUSE_AREAS.map((c) => [c.key, c.label]));
const KEY_BY_LABEL = new Map<string, CauseKey>(CAUSE_AREAS.map((c) => [c.label, c.key]));

/** Display label for a cause key. Unknown keys come back unchanged so nothing renders blank. */
export function causeLabel(key: string): string {
  return LABEL_BY_KEY.get(key) ?? key;
}

export function causeKeyFromLabel(label: string): CauseKey | null {
  return KEY_BY_LABEL.get(label) ?? null;
}

export function isCauseKey(value: unknown): value is CauseKey {
  return typeof value === 'string' && LABEL_BY_KEY.has(value);
}

/** News categories: the ten cause areas plus the coalition's own announcements (SPEC 4 news_items). */
export const NEWS_CATEGORIES = [...CAUSE_AREAS.map((c) => c.label), 'Coalition'] as const;
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];
