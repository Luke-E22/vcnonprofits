// The Ventura County filter for IRS EO BMF rows (SPEC 7.2). A row is kept when STATE is CA and
// its city is a county place or its five-digit ZIP is on the county ZIP list. A row that matches
// on only one of the two is kept and sent to review. A row whose only link to the county is a ZIP
// that straddles a county line (SHARED_ZIPS) is sent to review but not kept, so a Chatsworth,
// Malibu or Carpinteria organization on a sliver ZIP never reaches the Directory or the public
// organization count before a person looks at it. A county city on a shared ZIP is a plain match.
// Westlake Village is reviewed every time, as SPEC 7.2 asks.

import { POSTAL_PLACE_NAMES, cityNormalizedFor, normalizeCityName } from '@/data/cities';
import {
  isVenturaCountyZip,
  sharedZip,
  sharedZipCounties,
  venturaLandShare,
} from '@/data/ventura-county-zips';
import { zip5 } from './normalize';
import type { BmfRow } from './parse-bmf';

export type MatchedBy = 'city' | 'zip' | 'both' | 'none';

export interface RowClassification {
  /** Import the row. */
  keep: boolean;
  /** Which of the two tests matched; a shared ZIP counts as a ZIP match. */
  matchedBy: MatchedBy;
  /** Write the row to the import_review table for a human look. A row can be reviewed and not kept. */
  review: boolean;
  /** Why the row needs review; null when it does not. */
  reviewReason: string | null;
  /** The organizations.city_normalized value, or null when the city is not a county place. */
  cityNormalized: string | null;
  /** The five-digit ZIP, or null when the row has none. */
  zip5: string | null;
}

/**
 * USPS abbreviations the IRS file uses for county places that src/data/cities.ts spells out.
 * Looked up after normalizeCityName, so keys are upper case with single spaces.
 */
export const CITY_ALIASES: Readonly<Record<string, string>> = {
  'WESTLAKE VLG': 'WESTLAKE VILLAGE',
};

/** The display name cities.ts gives Westlake Village; SPEC 7.2 flags it for review every time. */
const WESTLAKE_VILLAGE = POSTAL_PLACE_NAMES['WESTLAKE VILLAGE'];

export type ClassifiableRow = Pick<BmfRow, 'CITY' | 'STATE' | 'ZIP'>;

function dropped(cityNormalized: string | null, zip: string | null): RowClassification {
  return {
    keep: false,
    matchedBy: 'none',
    review: false,
    reviewReason: null,
    cityNormalized,
    zip5: zip,
  };
}

/** "31 percent of its land is in Ventura County", from the Census land areas. */
function landShareNote(zip: string | null): string {
  const share = venturaLandShare(zip);
  if (share === null) return '';
  return ` (${Math.round(share * 100)} percent of its land is in Ventura County)`;
}

/** Classify one row: keep or drop, and whether a person should look at it. */
export function classifyRow(row: ClassifiableRow): RowClassification {
  const zip = zip5(row.ZIP);
  if ((row.STATE ?? '').trim().toUpperCase() !== 'CA') return dropped(null, zip);

  const cityUpper = normalizeCityName(row.CITY ?? '');
  const cityKey = CITY_ALIASES[cityUpper] ?? cityUpper;
  const cityNormalized = cityKey ? cityNormalizedFor(cityKey) : null;

  const cityMatch = cityNormalized !== null;
  const listedZip = isVenturaCountyZip(zip);
  const sharedOnly = !listedZip && sharedZip(zip) !== null;
  const zipMatch = listedZip || sharedOnly;
  if (!cityMatch && !zipMatch) return dropped(cityNormalized, zip);

  const matchedBy: MatchedBy = cityMatch && zipMatch ? 'both' : cityMatch ? 'city' : 'zip';
  const cityLabel = cityUpper || '(blank)';
  const reasons: string[] = [];
  if (matchedBy === 'city') {
    reasons.push(
      zip
        ? `City ${cityNormalized} matched but ZIP ${zip} is not on the county ZIP list`
        : `City ${cityNormalized} matched but the row has no five-digit ZIP`,
    );
  }
  if (matchedBy === 'zip') {
    reasons.push(
      sharedOnly
        ? `ZIP ${zip} straddles the county line with ${sharedZipCounties(zip)}${landShareNote(zip)} and city ${cityLabel} is not a county place`
        : `ZIP ${zip} matched but city ${cityLabel} is not a county place`,
    );
  }
  if (cityNormalized === WESTLAKE_VILLAGE) {
    reasons.push('Westlake Village straddles the Los Angeles County line');
  }

  return {
    keep: cityMatch || listedZip,
    matchedBy,
    review: reasons.length > 0,
    reviewReason: reasons.length > 0 ? reasons.join('; ') : null,
    cityNormalized,
    zip5: zip,
  };
}
