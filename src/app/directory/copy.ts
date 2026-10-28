// The Directory's count line and its source caption (SPEC 5.4; BRAND.md: every number names its
// source). Pure, so the page and its tests share them.

import { formatCount } from '@/lib/data/format';
import { BMF_SOURCE_NAME } from '@/lib/irs/summary';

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
