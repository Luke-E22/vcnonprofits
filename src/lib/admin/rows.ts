// Small pure helpers for the rows the admin reads with PostgREST embeds. An embedded relation comes
// back as an object, a one-element array or null depending on how PostgREST reads the foreign key,
// so every reader goes through asSingle.

/** The embedded row: an object, the first element of an array, or null. */
export function asSingle<T>(value: unknown): T | null {
  const candidate = Array.isArray(value) ? value[0] : value;
  if (!candidate || typeof candidate !== 'object') return null;
  return candidate as T;
}

/** The email on an embedded profiles row, or null. */
export function embeddedEmail(value: unknown): string | null {
  const profile = asSingle<{ email?: unknown }>(value);
  return profile && typeof profile.email === 'string' ? profile.email : null;
}

/** "yes" and "no" filter values from a query string; anything else is no filter. */
export type TriState = 'yes' | 'no' | '';

export function triState(value: string | string[] | undefined): TriState {
  const text = Array.isArray(value) ? value[0] : value;
  return text === 'yes' || text === 'no' ? text : '';
}

/** The first value of a query string parameter, trimmed. */
export function param(value: string | string[] | undefined): string {
  const text = Array.isArray(value) ? value[0] : value;
  return (text ?? '').trim();
}

/** A 1-based page number from a query string; anything else is page 1. */
export function pageParam(value: string | string[] | undefined): number {
  const page = Number.parseInt(param(value), 10);
  return Number.isFinite(page) && page >= 1 ? page : 1;
}

/** Strip the PostgREST pattern and list characters from search text before an ilike. */
export function likeText(value: string): string {
  return value
    .replace(/[%_*\\,().]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A query string from the set values, for links that keep the current filters. */
export function queryString(values: Record<string, string | number | null | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value === null || value === undefined || value === '') continue;
    params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
}

/** 1 of 3 pages for a total and a page size, never below 1. */
export function totalPages(total: number, perPage: number): number {
  return Math.max(1, Math.ceil(total / perPage));
}

/** A percentage with one decimal: "62.5%". Zero of zero is "0%". */
export function percent(part: number, whole: number): string {
  if (whole <= 0) return '0%';
  const value = Math.round((part / whole) * 1000) / 10;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}
