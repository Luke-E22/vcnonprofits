// The results page's counted copy and its source line (SPEC 5.3; BRAND.md: every number names its
// source). Pure, so the page and its tests share them.

import { BMF_SOURCE_NAME } from '@/lib/irs/summary';

const NUMBER_WORDS = [
  'zero',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The lead under "Your matches": "Three organizations that fit what you told us." (SPEC 5.3),
 * counted from the cards actually shown, so it stays true when match.results_count changes or an
 * organization has left the Directory. Null when no card is shown; the empty state speaks then.
 */
export function resultsLead(count: number): string | null {
  if (count <= 0) return null;
  if (count === 1) return 'One organization that fits what you told us.';
  return `${capitalize(countWord(count))} organizations that fit what you told us.`;
}

/** "See five more matches", or the right count when fewer are left. */
export function moreMatchesLabel(count: number): string {
  const word = countWord(count);
  return count === 1 ? `See ${word} more match` : `See ${word} more matches`;
}

/**
 * The caption under the cards, whose revenue bands, cities and cause areas come from the IRS file:
 * the same line the Directory shows under the same cards, dated by the month the seed recorded
 * (stats.as_of). Without that month the line names the file alone rather than guess a date.
 */
export function resultsSourceCaption(asOf: string | null | undefined): string {
  return asOf ? `Source: ${BMF_SOURCE_NAME}, ${asOf}.` : `Source: ${BMF_SOURCE_NAME}.`;
}
