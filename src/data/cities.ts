// Ventura County place names. Shared by the Directory, Donor Match and the IRS import.

/** The ten incorporated cities, in the order BRAND.md names them. */
export const CITIES = [
  'Camarillo',
  'Fillmore',
  'Moorpark',
  'Ojai',
  'Oxnard',
  'Port Hueneme',
  'Santa Paula',
  'Simi Valley',
  'Thousand Oaks',
  'Ventura',
] as const;
export type City = (typeof CITIES)[number];

export const UNINCORPORATED = 'Unincorporated Ventura County';

/**
 * The county choices the quiz offers for "Which city are you in?" (SPEC 6.5, question 2, asked
 * first since version 2 of the bank), in this order, before its last option, Outside the county.
 */
export const CITY_OPTIONS = [...CITIES, UNINCORPORATED] as const;
export type CityOption = (typeof CITY_OPTIONS)[number];

/**
 * Postal and unincorporated place names the IRS file uses, mapped to the display name stored in
 * organizations.city_normalized (SPEC 7.2). Keys are upper case, as the IRS writes them.
 */
export const POSTAL_PLACE_NAMES: Record<string, string> = {
  'NEWBURY PARK': 'Newbury Park (Thousand Oaks)',
  'OAK PARK': 'Oak Park',
  'OAK VIEW': 'Ojai Valley',
  'MEINERS OAKS': 'Ojai Valley',
  PIRU: 'Piru',
  SOMIS: 'Somis',
  'CASA CONEJO': 'Casa Conejo',
  'EL RIO': 'El Rio',
  SATICOY: 'Saticoy',
  'LAKE SHERWOOD': 'Lake Sherwood',
  'WESTLAKE VILLAGE': 'Westlake Village',
  'WESTLAKE VLG': 'Westlake Village',
  'BELL CANYON': 'Bell Canyon',
  'SAN BUENAVENTURA': 'Ventura',
  // Two more unincorporated places the IRS file uses (24 and 2 rows in the October 2026 file),
  // confirmed against Luke's reference list in data/reference.
  'SANTA ROSA VA': 'Santa Rosa Valley',
  'SANTA ROSA VALLEY': 'Santa Rosa Valley',
  'POINT MUGU': 'Point Mugu',
  'PT MUGU': 'Point Mugu',
  'PT MUGU NAWC': 'Point Mugu',
};

/**
 * Which quiz city option an organization in a given city_normalized belongs to. Postal names inside
 * a city's limits map to that city; the rest are unincorporated county.
 */
export const MATCH_CITY_OF_PLACE: Record<string, CityOption> = {
  'Newbury Park (Thousand Oaks)': 'Thousand Oaks',
  'Westlake Village': 'Thousand Oaks',
  'Ojai Valley': 'Ojai',
  'Oak Park': UNINCORPORATED,
  Piru: UNINCORPORATED,
  Somis: UNINCORPORATED,
  'Casa Conejo': UNINCORPORATED,
  'El Rio': UNINCORPORATED,
  Saticoy: UNINCORPORATED,
  'Lake Sherwood': UNINCORPORATED,
  'Bell Canyon': UNINCORPORATED,
  'Santa Rosa Valley': UNINCORPORATED,
  'Point Mugu': UNINCORPORATED,
};

/** Trim, collapse spaces and upper case a raw CITY value from the IRS file. */
export function normalizeCityName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ').toUpperCase();
}

const CITY_BY_UPPER = new Map<string, City>(CITIES.map((c) => [c.toUpperCase(), c]));

/** The city_normalized display name for a raw IRS CITY value, or null when it is not a county place. */
export function cityNormalizedFor(raw: string): string | null {
  const upper = normalizeCityName(raw);
  return CITY_BY_UPPER.get(upper) ?? POSTAL_PLACE_NAMES[upper] ?? null;
}

/** The quiz city option an organization belongs to, from its city_normalized. */
export function matchCityOf(cityNormalized: string | null | undefined): CityOption | null {
  if (!cityNormalized) return null;
  if ((CITIES as readonly string[]).includes(cityNormalized)) return cityNormalized as City;
  return MATCH_CITY_OF_PLACE[cityNormalized] ?? null;
}

export function isCityOption(value: unknown): value is CityOption {
  return typeof value === 'string' && (CITY_OPTIONS as readonly string[]).includes(value);
}

/**
 * Every city_normalized value a quiz or filter city option covers: the city itself, then each
 * postal or unincorporated place MATCH_CITY_OF_PLACE maps to it, in that table's order. Thousand
 * Oaks covers Newbury Park (Thousand Oaks) and Westlake Village, Ojai covers Ojai Valley, and
 * Unincorporated Ventura County covers every place mapped to it (the option is not itself a
 * city_normalized value). This is the inverse of matchCityOf.
 */
export function placesForCityOption(option: CityOption): string[] {
  const own = (CITIES as readonly string[]).includes(option) ? [option] : [];
  const covered = Object.entries(MATCH_CITY_OF_PLACE)
    .filter(([, city]) => city === option)
    .map(([place]) => place);
  return [...own, ...covered];
}
