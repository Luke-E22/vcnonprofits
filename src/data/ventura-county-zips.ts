// [CONFIRM] SPEC 14 item 4: Luke signs off on this ZIP list and the unincorporated place names
// before the first production import. Nothing in this file is final until then.
//
// Primary source: U.S. Census Bureau, 2020 Census ZIP Code Tabulation Area (ZCTA5) to 2020 County
// relationship file, tab20_zcta520_county20_natl.txt, read on 2026-10-27 at
// https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt
// Every ZCTA with a row whose GEOID_COUNTY_20 is 06111 (Ventura County, California) is listed. A
// ZCTA that also has a row for another county is in SHARED_ZIPS with that county named and the
// Census land areas copied as published (AREALAND_ZCTA5_20 and the 06111 row's AREALAND_PART), so
// the review screen can show how much of the ZIP lies in Ventura County.
//
// Secondary source, PO Box and unique ZIPs: a ZCTA covers delivery addresses only, so PO Box ZIPs
// such as 93002 (Ventura) are not in the Census file. Those come from zip-codes.com, "ZIP Codes of
// Ventura County, CA", https://www.zip-codes.com/county/ca-ventura.asp, read on 2026-10-27 (page
// dated October 1, 2026). That site is not an authority. Each ZIP was cross-checked against the
// October 2026 EO BMF, where it appears only with a Ventura County city name. The HUD USPS ZIP
// Code Crosswalk (login required) or a USPS lookup should confirm them before production.
// [CONFIRM]
//
// Place names in comments are the CITY values the October 2026 EO BMF uses for each ZIP.

export interface ZipSource {
  name: string;
  url: string;
  /** ISO date the source was read. */
  accessedOn: string;
  note: string;
}

export const VENTURA_COUNTY_FIPS = '06111';

export const ZIP_SOURCE: ZipSource = {
  name: 'U.S. Census Bureau, 2020 ZCTA to 2020 County relationship file (tab20_zcta520_county20_natl.txt)',
  url: 'https://www2.census.gov/geo/docs/maps-data/data/rel2020/zcta520/tab20_zcta520_county20_natl.txt',
  accessedOn: '2026-10-27',
  note: 'Rows where GEOID_COUNTY_20 is 06111 (Ventura County, California).',
};

export const PO_BOX_ZIP_SOURCE: ZipSource = {
  name: 'zip-codes.com, ZIP Codes of Ventura County, CA (not an authority; confirm with HUD or USPS)',
  url: 'https://www.zip-codes.com/county/ca-ventura.asp',
  accessedOn: '2026-10-27',
  note: 'PO Box and unique ZIPs that have no ZCTA. Page dated October 1, 2026.',
};

/** ZCTAs whose only county row in the Census file is Ventura County. */
export const VENTURA_COUNTY_ZCTAS: readonly string[] = [
  '91320', // Newbury Park
  '91360', // Thousand Oaks
  '91377', // Oak Park
  '93001', // Ventura
  '93003', // Ventura
  '93004', // Ventura
  '93010', // Camarillo
  '93012', // Camarillo
  '93015', // Fillmore
  '93021', // Moorpark
  '93022', // Oak View
  '93023', // Ojai
  '93030', // Oxnard
  '93033', // Oxnard
  '93035', // Oxnard
  '93036', // Oxnard
  '93040', // Piru
  '93041', // Port Hueneme
  '93042', // Point Mugu
  '93043', // Port Hueneme
  '93060', // Santa Paula
  '93063', // Simi Valley
  '93064', // Brandeis (no rows in the October 2026 file)
  '93065', // Simi Valley
  '93066', // Somis
];

/** PO Box and unique ZIPs from the secondary source. [CONFIRM] */
export const VENTURA_COUNTY_PO_BOX_ZIPS: readonly string[] = [
  '91319', // Newbury Park
  '91358', // Thousand Oaks
  '91359', // Thousand Oaks, Westlake Village
  '93002', // Ventura
  '93005', // Ventura
  '93006', // Ventura
  '93007', // Ventura
  '93009', // Ventura
  '93011', // Camarillo
  '93016', // Fillmore
  '93020', // Moorpark
  '93024', // Ojai
  '93031', // Oxnard
  '93032', // Oxnard
  '93034', // Oxnard
  '93044', // Port Hueneme
  '93061', // Santa Paula
  '93062', // Simi Valley
  '93094', // Simi Valley
  '93099', // Simi Valley (no rows in the October 2026 file)
];

/** Every ZIP the county filter treats as inside Ventura County without a second look. */
export const VENTURA_COUNTY_ZIPS: readonly string[] = [
  ...VENTURA_COUNTY_ZCTAS,
  ...VENTURA_COUNTY_PO_BOX_ZIPS,
].sort();

export interface SharedZip {
  /** The other counties the Census file lists for the ZCTA. */
  counties: readonly string[];
  /** AREALAND_ZCTA5_20 in square meters, as published. */
  areaLand: number;
  /** AREALAND_PART for the Ventura County row in square meters, as published. */
  areaLandInVentura: number;
  /** The CITY values the October 2026 EO BMF uses for the ZIP, most common first. */
  places: readonly string[];
}

/**
 * ZCTAs that straddle a county line. The county filter keeps rows with these ZIPs but sends them to
 * review, naming the neighboring county.
 */
export const SHARED_ZIPS: Readonly<Record<string, SharedZip>> = {
  '90265': {
    counties: ['Los Angeles County'],
    areaLand: 287514073,
    areaLandInVentura: 90377454,
    places: ['Malibu'],
  },
  '91304': {
    counties: ['Los Angeles County'],
    areaLand: 25181620,
    areaLandInVentura: 3503100,
    places: ['West Hills', 'Canoga Park'],
  },
  '91307': {
    counties: ['Los Angeles County'],
    areaLand: 21082769,
    areaLandInVentura: 9446171,
    places: ['West Hills', 'Bell Canyon'],
  },
  '91311': {
    counties: ['Los Angeles County'],
    areaLand: 84341444,
    areaLandInVentura: 2785954,
    places: ['Chatsworth'],
  },
  '91361': {
    counties: ['Los Angeles County'],
    areaLand: 74766396,
    areaLandInVentura: 61805776,
    places: ['Westlake Village', 'Thousand Oaks', 'Lake Sherwood'],
  },
  '91362': {
    counties: ['Los Angeles County'],
    areaLand: 49181588,
    areaLandInVentura: 46497675,
    places: ['Westlake Village', 'Thousand Oaks'],
  },
  '93013': {
    counties: ['Santa Barbara County'],
    areaLand: 107175424,
    areaLandInVentura: 27161421,
    places: ['Carpinteria'],
  },
  '93225': {
    counties: ['Kern County'],
    areaLand: 290198583,
    areaLandInVentura: 185528478,
    places: ['Frazier Park'],
  },
  '93252': {
    counties: ['Kern County', 'San Luis Obispo County', 'Santa Barbara County'],
    areaLand: 1156539478,
    areaLandInVentura: 769056802,
    places: ['Maricopa'],
  },
};

const COUNTY_ZIP_SET = new Set(VENTURA_COUNTY_ZIPS);

/** True when the ZIP is on the Ventura County list (not counting shared ZIPs). */
export function isVenturaCountyZip(zip: string | null | undefined): boolean {
  return zip != null && COUNTY_ZIP_SET.has(zip);
}

/** The shared-ZIP entry for a ZIP, or null when it is not shared. */
export function sharedZip(zip: string | null | undefined): SharedZip | null {
  return zip != null && Object.hasOwn(SHARED_ZIPS, zip) ? SHARED_ZIPS[zip] : null;
}

/** The neighboring counties of a shared ZIP as a sentence fragment, or null when not shared. */
export function sharedZipCounties(zip: string | null | undefined): string | null {
  const entry = sharedZip(zip);
  if (!entry) return null;
  const names = entry.counties;
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** The share of a shared ZIP's land area inside Ventura County, 0 to 1, or null when not shared. */
export function venturaLandShare(zip: string | null | undefined): number | null {
  const entry = sharedZip(zip);
  if (!entry || entry.areaLand <= 0) return null;
  return entry.areaLandInVentura / entry.areaLand;
}
