// The results page's counted copy and its source line (SPEC 5.3; BRAND.md: every number names its
// source). Pure, so the page and its tests share them.

import { MISSION_SOURCE_SENTENCE } from '@/app/directory/copy';
import { taxPeriodLabel } from '@/app/directory/[slug]/profile';
import { BMF_SOURCE_NAME } from '@/lib/irs/summary';

/** The name the profile page's revenue line gives ProPublica (src/app/directory/[slug]/profile.ts). */
const PROPUBLICA_SOURCE_NAME = 'ProPublica Nonprofit Explorer';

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

/** "A", "A and B" or "A, B, and C". */
function listOf(items: readonly string[]): string {
  return new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(items);
}

/** What the source caption needs to know about one card. */
export interface CaptionCard {
  name: string;
  revenue_source: string | null;
  /**
   * The ProPublica return's tax period (YYYYMM). Optional because MatchResultOrganization does not
   * carry it yet; once the data layer selects it, the line dates the return as the profile does.
   */
  revenue_tax_period?: string | null;
}

/** "ProPublica Nonprofit Explorer, return for the tax period ending June 2024." or undated. */
function proPublicaSource(period: string | null, returns: number): string {
  if (!period) return `${PROPUBLICA_SOURCE_NAME}.`;
  const noun = returns === 1 ? 'return' : 'returns';
  return `${PROPUBLICA_SOURCE_NAME}, ${noun} for the tax period ending ${period}.`;
}

/**
 * The caption under the cards, whose revenue bands, cities and cause areas come from the IRS file:
 * the same line the Directory shows under the same cards, dated by the month the seed recorded
 * (stats.as_of). Without that month the line names the file alone rather than guess a date.
 *
 * When ProPublica enrichment replaced a card's IRS revenue with a newer return (revenue_source
 * 'propublica'), the line adds the ProPublica source the profile page gives, dated by the return's
 * tax period when the card carries one. It reads as on the profile when every card in the list is
 * enriched from the same period, and otherwise names the organizations for each period, so no
 * card's revenue is credited to the wrong source or date.
 *
 * It ends with the sentence the Directory carries about missions, which the IRS file does not hold.
 */
export function resultsSourceCaption(
  asOf: string | null | undefined,
  cards: readonly CaptionCard[] = [],
): string {
  const base = asOf ? `Source: ${BMF_SOURCE_NAME}, ${asOf}.` : `Source: ${BMF_SOURCE_NAME}.`;
  const revenue = proPublicaLines(cards);
  return [base, revenue, MISSION_SOURCE_SENTENCE].filter(Boolean).join(' ');
}

/** The lines crediting ProPublica for the cards whose revenue came from it, or an empty string. */
function proPublicaLines(cards: readonly CaptionCard[]): string {
  const enriched = cards.filter((card) => card.revenue_source === 'propublica');
  if (enriched.length === 0) return '';
  // The enriched cards by the month their return closed, in card order; null is undated.
  const byPeriod = new Map<string | null, string[]>();
  for (const card of enriched) {
    const period = taxPeriodLabel(card.revenue_tax_period);
    byPeriod.set(period, [...(byPeriod.get(period) ?? []), card.name]);
  }
  const groups = [...byPeriod];
  const [only] = groups;
  if (enriched.length === cards.length && groups.length === 1 && only) {
    return `Revenue: ${proPublicaSource(only[0], only[1].length)}`;
  }
  return groups
    .map(
      ([period, names]) =>
        `Revenue for ${listOf(names)}: ${proPublicaSource(period, names.length)}`,
    )
    .join(' ');
}
