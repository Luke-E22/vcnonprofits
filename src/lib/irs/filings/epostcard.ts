// The IRS Form 990-N (e-Postcard) file: one pipe-delimited line per filing, about 1.5 million lines.
// The smallest groups file nothing else, so this is the only place their website appears.

import { digitsEin } from '../normalize';
import { detached } from './filing-index';
import type { PostcardFiling } from './types';

export const EPOSTCARD_URL = 'https://apps.irs.gov/pub/epostcard/data-download-epostcard.zip';

const SEPARATOR = '|';
const TAX_YEAR_COLUMN = 1;
const LEGAL_NAME_COLUMN = 2;
const TERMINATED_COLUMN = 4;
const WEBSITE_COLUMN = 7;

/**
 * An email address filed as the website, with or without a scheme in front. A real URL can hold an
 * @ as well, as in youtube.com/@name, so this matches only when the address is all there is.
 */
const EMAIL_ONLY = /^(?:https?:\/\/)?[^\s/@]+@[^\s/@]+\.[^\s/@]+$/i;

function parseWebsite(raw: string): string | null {
  const website = detached(raw.trim());
  return website === '' || EMAIL_ONLY.test(website) ? null : website;
}

export function parsePostcardLine(line: string): PostcardFiling | null {
  const columns = line.split(SEPARATOR);
  if (columns.length <= WEBSITE_COLUMN) return null;
  const ein = digitsEin(columns[0]);
  if (ein.length !== 9) return null;
  const year = columns[TAX_YEAR_COLUMN].trim();
  return {
    ein,
    taxYear: /^\d{4}$/.test(year) ? Number(year) : null,
    legalName: detached(columns[LEGAL_NAME_COLUMN].trim()) || null,
    websiteText: parseWebsite(columns[WEBSITE_COLUMN]),
    terminated: columns[TERMINATED_COLUMN].trim().toUpperCase() === 'T',
  };
}

/** Newest tax year per wanted EIN. */
export function latestPostcards(
  lines: Iterable<string>,
  wanted: ReadonlySet<string>,
): Map<string, PostcardFiling> {
  const latest = new Map<string, PostcardFiling>();
  for (const line of lines) {
    // Nearly every line is some other organization's, so read its EIN before splitting it.
    const einEnd = line.indexOf(SEPARATOR);
    if (einEnd < 0 || !wanted.has(digitsEin(line.slice(0, einEnd)))) continue;
    const filing = parsePostcardLine(line);
    if (!filing) continue;
    const current = latest.get(filing.ein);
    if (!current || (filing.taxYear ?? 0) > (current.taxYear ?? 0)) latest.set(filing.ein, filing);
  }
  return latest;
}
