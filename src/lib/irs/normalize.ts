// Field-level helpers that turn the IRS file's strings into the values organizations stores.

/** Tokens kept in upper case even though they contain vowels. */
const ACRONYMS = new Set([
  'YMCA',
  'YWCA',
  'PTA',
  'PTO',
  'PTSA',
  'PTSO',
  'PFA',
  'PFO',
  'USA',
  'US',
  'LLC',
  'LLP',
  'LP',
  'CA',
  'FFA',
  'FHA',
  '4-H',
  '4H',
  'AA',
  'NA',
  'AARP',
  'VFW',
  'ROTC',
  'JROTC',
  'NAACP',
  'ACLU',
  'AIDS',
  'HIV',
  'LGBT',
  'LGBTQ',
  'STEM',
  'STEAM',
  'DAR',
  'SAR',
  'BPOE',
  'IBEW',
  'UAW',
  'SEIU',
  'AFSCME',
  'CSEA',
  'CTA',
  'NEA',
  'AFL',
  'CIO',
  'AFL-CIO',
  'UCLA',
  'USC',
  'CSU',
  'UC',
  'CSUCI',
  'UCSB',
  'IOOF',
  'AMVETS',
  'ASB',
  'FOP',
  'DAV',
  'CPA',
  'EMS',
  'EMT',
  'ADA',
  'AYSO',
  'NAMI',
  'SPCA',
  'ASPCA',
  'PO',
  'HOA',
  'OES',
  'CERT',
  'ROP',
  'PBS',
  'NPR',
  'FBO',
  'UA',
  'UW',
  'DBA',
  'ESQ',
  'NY',
  'YC',
  'NCSY',
]);

/**
 * Short vowel-less abbreviations that read as words, so they take title case ("St Johns", not
 * "ST Johns"). Everything else without a vowel (LLC, DVM, NW) stays in capitals.
 */
const TITLE_CASE_ABBREVIATIONS = new Set([
  'ST',
  'MT',
  'FT',
  'PT',
  'DR',
  'RD',
  'BLVD',
  'HWY',
  'LN',
  'CTR',
  'STE',
  'APT',
  'BLDG',
  'DEPT',
  'MGMT',
  'SVCS',
  'SVC',
  'SCHL',
  'JR',
  'SR',
  'MR',
  'MRS',
  'MS',
  'FDN',
  'TRST',
  'TR',
  'WM',
  'CHRS',
  'PKWY',
  'PLZ',
  'TWP',
  'CNTY',
  'CMTY',
  'CTY',
  'CHRCH',
  'MTN',
  'HTS',
  'VLG',
  'VLY',
  'SPGS',
  'CYN',
  'CRK',
  'LK',
  'PK',
]);

/** Lower-cased except as the first word. */
const LOWER_WORDS = new Set([
  'of',
  'and',
  'for',
  'the',
  'in',
  'at',
  'on',
  'by',
  'de',
  'del',
  'la',
  'y',
]);

const ROMAN_NUMERAL = /^(II|III|IV|VI|VII|VIII|IX|XI|XII)$/;
const ORDINAL = /^(\d+)(ST|ND|RD|TH)$/i;
/** Y counts, so MY, SKY and RHYTHM take title case instead of staying in capitals. */
const HAS_VOWEL = /[AEIOUY]/;

function capitalize(word: string): string {
  return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
}

/** Case one alphabetic run, keeping apostrophes: CHILDREN'S to Children's, O'BRIEN to O'Brien. */
function caseRun(run: string): string {
  const segments = run.split("'");
  return segments
    .map((segment, index) => {
      if (index === 0) {
        if (segment.length > 4 && segment.toUpperCase().startsWith('MC')) {
          return 'Mc' + capitalize(segment.slice(2));
        }
        return capitalize(segment);
      }
      return segments[index - 1].length === 1 ? capitalize(segment) : segment.toLowerCase();
    })
    .join("'");
}

function caseToken(token: string, isFirst: boolean): string {
  const core = token.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  if (!core) return token;
  const upper = core.toUpperCase();
  if (ACRONYMS.has(upper)) return token.toUpperCase();
  if (/[-/]/.test(core)) {
    // Each side of a hyphen or slash is cased on its own: US-CHINA to US-China.
    return token
      .split(/([-/])/)
      .map((part, index) => (index % 2 === 0 ? caseToken(part, isFirst && index === 0) : part))
      .join('');
  }
  if (ROMAN_NUMERAL.test(upper)) return token.toUpperCase();
  if (/^[A-Z]+$/.test(upper) && upper.length >= 2 && !HAS_VOWEL.test(upper)) {
    if (!TITLE_CASE_ABBREVIATIONS.has(upper)) return token.toUpperCase();
  }
  if (!isFirst && LOWER_WORDS.has(upper.toLowerCase())) return token.toLowerCase();
  const ordinal = ORDINAL.exec(upper);
  if (ordinal) return token.toLowerCase();
  return token.replace(/[A-Za-z]+(?:'[A-Za-z]+)*/g, (run) => caseRun(run));
}

/**
 * A readable form of an all-caps IRS name: title case with a conservative exception list.
 * Acronyms and vowel-less tokens stay in capitals (Y counts as a vowel), hyphenated parts are
 * cased one by one, small words are lower-cased except first, and nothing is invented: "ST JOHNS"
 * becomes "St Johns", not "St. John's".
 */
export function displayName(name: string | null | undefined): string {
  const cleaned = (name ?? '')
    .replace(/\s+/g, ' ')
    .replace(/,(?=\S)/g, ', ')
    .trim();
  if (!cleaned) return '';
  return cleaned
    .split(' ')
    .map((token, index) => caseToken(token, index === 0))
    .join(' ');
}

/** The nine-digit EIN, left-padded with zeros, with any dash or space removed. */
export function digitsEin(ein: string | number | null | undefined): string {
  const digits = String(ein ?? '').replace(/\D/g, '');
  if (!digits) return '';
  return digits.padStart(9, '0');
}

/** The EIN as the IRS prints it: "12-3456789". */
export function formatEin(ein: string | number | null | undefined): string {
  const digits = digitsEin(ein);
  if (digits.length !== 9) return digits;
  return `${digits.slice(0, 2)}-${digits.slice(2)}`;
}

/** The year from a RULING value in YYYYMM form, or null when the value is empty or not a date. */
export function rulingYear(ruling: string | null | undefined): number | null {
  const match = /^(\d{4})(\d{2})$/.exec((ruling ?? '').trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  if (year < 1900 || year > 2100 || month < 1 || month > 12) return null;
  return year;
}

/** The five-digit ZIP from a ZIP or ZIP+4 value, or null when there is none. */
export function zip5(zip: string | null | undefined): string | null {
  const match = /^(\d{5})(?:-?\d{0,4})?$/.exec((zip ?? '').trim());
  return match ? match[1] : null;
}

/** Lower-case kebab text: letters, digits and single hyphens, "&" written out as "and". */
export function kebab(text: string | null | undefined): string {
  return (text ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * The slug before collision handling: kebab name plus kebab city. The seed script appends a short
 * EIN suffix only when two organizations share the same base.
 */
export function baseSlug(name: string, city: string | null | undefined): string {
  return [kebab(name), kebab(city)].filter(Boolean).join('-');
}

/** A dollar amount from the file, or null when the field is empty or not numeric. */
export function parseAmount(value: string | null | undefined): number | null {
  const text = (value ?? '').replace(/[,\s$]/g, '').trim();
  if (text === '') return null;
  if (!/^-?\d+(\.\d+)?$/.test(text)) return null;
  const amount = Number(text);
  return Number.isFinite(amount) ? amount : null;
}

/** An empty-string field as null, otherwise the trimmed string. */
export function nullIfEmpty(value: string | null | undefined): string | null {
  const text = (value ?? '').trim();
  return text === '' ? null : text;
}
