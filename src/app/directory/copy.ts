// The Directory's lead, description, count line and source caption (SPEC 5.4; BRAND.md: every
// number names its source). Pure, so the page and its tests share them.

import { formatCount } from '@/lib/data/format';
import { BMF_SOURCE_NAME } from '@/lib/irs/summary';

// Never "every nonprofit in the county": the Directory holds what the IRS import kept (subsections
// 03, 04 and 06, active organizations only), as home, About and /terms already say.

/** The PageHeader lead on /directory. */
export const DIRECTORY_LEAD =
  'Nonprofits across the county, drawn from public IRS records, in one place. Look up an organization by name, city or EIN, or find your own and claim it.';

/** The meta, Open Graph and Twitter description of /directory. */
export const DIRECTORY_DESCRIPTION =
  'Nonprofits across Ventura County, drawn from public IRS records, in one place. Search by name, city or EIN and narrow the list by cause area, city, size and verified profiles.';

/** "3,855 organizations" for the whole Directory, "42 organizations match" for a search or filter. */
export function countLine(total: number, narrowed: boolean): string {
  const noun = total === 1 ? 'organization' : 'organizations';
  if (!narrowed) return `${formatCount(total)} ${noun}`;
  return `${formatCount(total)} ${noun} ${total === 1 ? 'matches' : 'match'}`;
}

/**
 * The caption under a count or a profile's IRS figures: the IRS file the Directory is read from,
 * dated by the month the seed recorded (stats.as_of). Without that month the line names the file
 * alone rather than guess a date.
 */
export function bmfCaption(asOf: string | null | undefined): string {
  return asOf ? `Source: ${BMF_SOURCE_NAME}, ${asOf}.` : `Source: ${BMF_SOURCE_NAME}.`;
}

/**
 * Said under every list of cards. A card shows a mission without its own source line, and the IRS
 * file the caption names holds no missions. Static, so it needs no column and no migration.
 */
export const MISSION_SOURCE_SENTENCE =
  'Missions come from each organization or its latest IRS filing.';

/** The caption under the Directory's cards: the IRS file, then where the missions come from. */
export function directoryCaption(asOf: string | null | undefined): string {
  return `${bmfCaption(asOf)} ${MISSION_SOURCE_SENTENCE}`;
}
