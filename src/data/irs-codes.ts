// IRS Exempt Organizations Business Master File (EO BMF) code tables.
//
// Every description below is copied from the IRS field definitions that ship with the extract:
// "Exempt Organizations Business Master File Extract (EO BMF)", January 2026 edition,
// https://www.irs.gov/pub/foia/ig/tege/eo-info.pdf. Nothing here is guessed. A code the IRS does
// not define is not defined here either.

/** The organizations.irs_status values (SPEC 4). */
export type IrsStatus = 'active' | 'revoked' | 'unknown';

interface SubsectionEntry {
  /** The Internal Revenue Code section the subsection code stands for, when the IRS names one. */
  section: string | null;
  label: string;
}

/**
 * SUBSECTION codes: "the codes shown under section 501(c) of the Internal Revenue Code of 1986,
 * which define the category under which an organization may be exempt". Labels join the
 * classification descriptions the IRS lists for the subsection.
 */
export const SUBSECTION_CODES = {
  '01': { section: '501(c)(1)', label: 'Government instrumentality' },
  '02': { section: '501(c)(2)', label: 'Title-holding corporation' },
  '03': {
    section: '501(c)(3)',
    label: 'Charitable, educational, literary, religious or scientific organization',
  },
  '04': {
    section: '501(c)(4)',
    label: 'Civic league, local association of employees or social welfare organization',
  },
  '05': { section: '501(c)(5)', label: 'Agricultural, horticultural or labor organization' },
  '06': {
    section: '501(c)(6)',
    label: 'Board of trade, business league, chamber of commerce or real estate board',
  },
  '07': { section: '501(c)(7)', label: 'Pleasure, recreational or social club' },
  '08': { section: '501(c)(8)', label: 'Fraternal beneficiary society, order or association' },
  '09': { section: '501(c)(9)', label: "Voluntary employees' beneficiary association" },
  '10': { section: '501(c)(10)', label: 'Domestic fraternal society or association' },
  '11': { section: '501(c)(11)', label: 'Teachers retirement fund association' },
  '12': {
    section: '501(c)(12)',
    label:
      'Benevolent life insurance association, mutual ditch or irrigation company, mutual cooperative telephone company or like organization',
  },
  '13': { section: '501(c)(13)', label: 'Burial association or cemetery company' },
  '14': { section: '501(c)(14)', label: 'Credit union or other mutual corporation or association' },
  '15': {
    section: '501(c)(15)',
    label: 'Mutual insurance company or association other than life or marine',
  },
  '16': { section: '501(c)(16)', label: 'Corporation financing crop operations' },
  '17': { section: '501(c)(17)', label: 'Supplemental unemployment compensation trust or plan' },
  '18': { section: '501(c)(18)', label: 'Employee funded pension trust (created before 6/25/59)' },
  '19': { section: '501(c)(19)', label: 'Post or organization of war veterans' },
  '20': { section: '501(c)(20)', label: 'Legal service organization' },
  '21': { section: '501(c)(21)', label: 'Black lung trust' },
  '22': { section: '501(c)(22)', label: 'Multiemployer pension plan' },
  '23': { section: '501(c)(23)', label: 'Veterans association formed prior to 1880' },
  '24': { section: '501(c)(24)', label: 'Trust described in section 4049 of ERISA' },
  '25': { section: '501(c)(25)', label: 'Title holding company for pensions and similar plans' },
  '26': {
    section: '501(c)(26)',
    label: 'State-sponsored high risk health insurance organization',
  },
  '27': { section: '501(c)(27)', label: "State-sponsored workers' compensation reinsurance" },
  '29': { section: '501(c)(29)', label: 'ACA 1322 qualified nonprofit health insurance issuer' },
  '40': { section: '501(d)', label: 'Apostolic and religious organization' },
  '50': { section: '501(e)', label: 'Cooperative hospital service organization' },
  '60': {
    section: '501(f)',
    label: 'Cooperative service organization of operating educational organization',
  },
  '70': { section: '501(k)', label: 'Child care organization' },
  '71': { section: null, label: 'Charitable risk pool' },
  '81': { section: null, label: 'Qualified state-sponsored tuition program' },
  '92': { section: '4947(a)(1)', label: 'Private foundation (Form 990-PF filer)' },
} as const satisfies Record<string, SubsectionEntry>;

export type SubsectionCode = keyof typeof SUBSECTION_CODES;

/**
 * CLASSIFICATION codes, "a further breakdown of the Internal Revenue Code subsections", keyed by
 * subsection then by the single classification digit. The CLASSIFICATION field holds one to four
 * digits; the first is the primary one.
 */
export const CLASSIFICATION_CODES: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  '01': { '1': 'Government instrumentality' },
  '02': { '1': 'Title-holding corporation' },
  '03': {
    '1': 'Charitable organization',
    '2': 'Educational organization',
    '3': 'Literary organization',
    '4': 'Organization to prevent cruelty to animals',
    '5': 'Organization to prevent cruelty to children',
    '6': 'Organization for public safety testing',
    '7': 'Religious organization',
    '8': 'Scientific organization',
  },
  '04': {
    '1': 'Civic league',
    '2': 'Local association of employees',
    '3': 'Social welfare organization',
  },
  '05': {
    '1': 'Agricultural organization',
    '2': 'Horticultural organization',
    '3': 'Labor organization',
  },
  '06': {
    '1': 'Board of trade',
    '2': 'Business league',
    '3': 'Chamber of commerce',
    '4': 'Real estate board',
  },
  '07': { '1': 'Pleasure, recreational, or social club' },
  '08': { '1': 'Fraternal beneficiary society, order or association' },
  '09': {
    '1': "Voluntary employees' beneficiary association (non-government employees)",
    '2': "Voluntary employees' beneficiary association (government employees)",
  },
  '10': { '1': 'Domestic fraternal societies and associations' },
  '11': { '1': 'Teachers retirement fund association' },
  '12': {
    '1': 'Benevolent life insurance association',
    '2': 'Mutual ditch or irrigation company',
    '3': 'Mutual cooperative telephone company',
    '4': 'Organization like those on the three preceding lines',
  },
  '13': { '1': 'Burial association', '2': 'Cemetery company' },
  '14': { '1': 'Credit union', '2': 'Other mutual corporation or association' },
  '15': { '1': 'Mutual insurance company or association other than life or marine' },
  '16': { '1': 'Corporation financing crop operations' },
  '17': { '1': 'Supplemental unemployment compensation trust or plan' },
  '18': { '1': 'Employee funded pension trust (created before 6/25/59)' },
  '19': { '1': 'Post or organization of war veterans' },
  '20': { '1': 'Legal service organization' },
  '21': { '1': 'Black lung trust' },
  '22': { '1': 'Multiemployer pension plan' },
  '23': { '1': 'Veterans association formed prior to 1880' },
  '24': { '1': 'Trust described in section 4049 of ERISA' },
  '25': { '1': 'Title holding company for pensions and similar plans' },
  '26': { '1': 'State-sponsored high risk health insurance organization' },
  '27': { '1': "State-sponsored workers' compensation reinsurance" },
  '29': { '1': 'ACA 1322 qualified nonprofit health insurance issuer' },
  '40': { '1': 'Apostolic and religious organization (501(d))' },
  '50': { '1': 'Cooperative hospital service organization (501(e))' },
  '60': { '1': 'Cooperative service organization of operating educational organization (501(f))' },
  '70': { '1': 'Child care organization (501(k))' },
  '71': { '1': 'Charitable risk pool' },
  '81': { '1': 'Qualified state-sponsored tuition program' },
  '92': { '1': '4947(a)(1) private foundation (Form 990-PF filer)' },
};

/** FOUNDATION codes, as the IRS describes them. */
export const FOUNDATION_CODES = {
  '00': 'All organizations except 501(c)(3)',
  '02': 'Private operating foundation exempt from paying excise taxes on investment income',
  '03': 'Private operating foundation (other)',
  '04': 'Private non-operating foundation',
  '09': 'Suspense',
  '10': 'Church 170(b)(1)(A)(i)',
  '11': 'School 170(b)(1)(A)(ii)',
  '12': 'Hospital or medical research organization 170(b)(1)(A)(iii)',
  '13': 'Organization that operates for the benefit of a college or university and is owned or operated by a governmental unit 170(b)(1)(A)(iv)',
  '14': 'Governmental unit 170(b)(1)(A)(v)',
  '15': 'Organization that receives a substantial part of its support from a governmental unit or the general public 170(b)(1)(A)(vi)',
  '16': 'Organization that normally receives no more than one-third of its support from gross investment income and unrelated business income and at the same time more than one-third of its support from contributions, fees, and gross receipts related to exempt purposes 509(a)(2)',
  '17': 'Organizations operated solely for the benefit of and in conjunction with organizations described in 10 through 16 above 509(a)(3)',
  '18': 'Organization organized and operated to test for public safety 509(a)(4)',
  '21': '509(a)(3) Type I',
  '22': '509(a)(3) Type II',
  '23': '509(a)(3) Type III functionally integrated',
  '24': '509(a)(3) Type III not functionally integrated',
  '25': 'Agriculture research organization 170(b)(1)(A)(ix)',
} as const satisfies Record<string, string>;

export type FoundationCode = keyof typeof FOUNDATION_CODES;

/** Private operating (02, 03) and private non-operating (04) foundations. */
export const PRIVATE_FOUNDATION_CODES: readonly FoundationCode[] = ['02', '03', '04'];

/** The public charity classifications: 10 to 18 and 21 to 25. */
export const PUBLIC_CHARITY_FOUNDATION_CODES: readonly FoundationCode[] = [
  '10',
  '11',
  '12',
  '13',
  '14',
  '15',
  '16',
  '17',
  '18',
  '21',
  '22',
  '23',
  '24',
  '25',
];

/**
 * STATUS codes: "the type of exemption held by the organization". An organization whose exemption
 * the IRS has revoked is removed from the file and published on a separate revocation list, so
 * every code here is a kind of exemption. SPEC 7.3 still maps a row that is present with a
 * non-active code to irs_status 'revoked' (hidden, kept for the refresh), and SPEC 7.4 maps a row
 * that has left the file to 'unknown'; see irsStatusFrom.
 */
export const STATUS_CODES = {
  '01': 'Unconditional exemption',
  '02': 'Conditional exemption',
  '12': 'Trust described in section 4947(a)(2) of the Internal Revenue Code',
  '25': 'Organization terminating its private foundation status under section 507(b)(1)(B) of the Code',
} as const satisfies Record<string, string>;

export type StatusCode = keyof typeof STATUS_CODES;

/** Status codes that count as an active exemption for organizations.irs_status. */
export const ACTIVE_STATUS_CODES: readonly StatusCode[] = ['01', '02', '25'];

/** DEDUCTIBILITY codes: whether contributions to the organization are deductible. */
export const DEDUCTIBILITY_CODES = {
  '1': 'Contributions are deductible',
  '2': 'Contributions are not deductible',
  '4': 'Contributions are deductible by treaty (foreign organizations)',
} as const satisfies Record<string, string>;

export type DeductibilityCode = keyof typeof DEDUCTIBILITY_CODES;

/** FILING_REQ_CD codes: "the primary return(s) the organization is required to file". */
export const FILING_REQ_CODES = {
  '00': 'Not required to file (all other)',
  '01': 'Form 990 (all other) or Form 990-EZ return',
  '02': 'Required to file Form 990-N, income less than $50,000 per year',
  '03': 'Form 990 group return',
  '04': 'Required to file Form 990-BL (black lung trusts)',
  '06': 'Not required to file (church)',
  '07': 'Government 501(c)(1)',
  '13': 'Not required to file (religious organization)',
  '14': 'Not required to file (instrumentalities of states or political subdivisions)',
} as const satisfies Record<string, string>;

export type FilingReqCode = keyof typeof FILING_REQ_CODES;

/** The filing requirement code that says income is under $50,000 (Form 990-N). */
export const FORM_990N_FILING_REQ_CODE: FilingReqCode = '02';

/** NTEE major groups: the first letter of NTEE_CD. */
export const NTEE_MAJOR_GROUPS = {
  A: 'Arts, culture and humanities',
  B: 'Education',
  C: 'Environment',
  D: 'Animal-related',
  E: 'Health care',
  F: 'Mental health and crisis intervention',
  G: 'Voluntary health associations and medical disciplines',
  H: 'Medical research',
  I: 'Crime and legal-related',
  J: 'Employment',
  K: 'Food, agriculture and nutrition',
  L: 'Housing and shelter',
  M: 'Public safety, disaster preparedness and relief',
  N: 'Recreation and sports',
  O: 'Youth development',
  P: 'Human services',
  Q: 'International, foreign affairs and national security',
  R: 'Civil rights, social action and advocacy',
  S: 'Community improvement and capacity building',
  T: 'Philanthropy, voluntarism and grantmaking foundations',
  U: 'Science and technology',
  V: 'Social science',
  W: 'Public and societal benefit',
  X: 'Religion-related',
  Y: 'Mutual and membership benefit',
  Z: 'Unknown',
} as const satisfies Record<string, string>;

export type NteeMajorGroup = keyof typeof NTEE_MAJOR_GROUPS;

/** The NTEE major group for grantmakers; SPEC 6.4 sets donor_match_eligible false for it. */
export const GRANTMAKING_NTEE_GROUP: NteeMajorGroup = 'T';

function clean(code: string | null | undefined): string {
  return (code ?? '').trim();
}

/** True for the private foundation codes 02, 03 and 04. */
export function isPrivateFoundation(foundationCode: string | null | undefined): boolean {
  return (PRIVATE_FOUNDATION_CODES as readonly string[]).includes(clean(foundationCode));
}

/** True for the public charity foundation codes 10 to 18 and 21 to 25. */
export function isPublicCharity(foundationCode: string | null | undefined): boolean {
  return (PUBLIC_CHARITY_FOUNDATION_CODES as readonly string[]).includes(clean(foundationCode));
}

/**
 * organizations.irs_status from the STATUS field (SPEC 7.3): 'active' for 01, 02 and 25; 'revoked'
 * for any other code the row carries (12, a 4947(a)(2) trust, or a code the IRS does not define),
 * which hides the profile from the Directory and Donor Match and keeps the row for the monthly
 * refresh and its member email (SPEC 12); 'unknown' when the field is blank, which says nothing
 * about the exemption. The refresh itself sets 'unknown' for an organization that has left the
 * file (SPEC 7.4).
 */
export function irsStatusFrom(statusCode: string | null | undefined): IrsStatus {
  const code = clean(statusCode);
  if (code === '') return 'unknown';
  return (ACTIVE_STATUS_CODES as readonly string[]).includes(code) ? 'active' : 'revoked';
}

/** True for subsection 03, the 501(c)(3) organizations. */
export function isCharity(subsection: string | null | undefined): boolean {
  return clean(subsection) === '03';
}

export function isSubsectionCode(value: unknown): value is SubsectionCode {
  return typeof value === 'string' && Object.hasOwn(SUBSECTION_CODES, value);
}

/** The IRS section for a subsection code, for example "501(c)(4)", or null when unknown. */
export function subsectionSection(subsection: string | null | undefined): string | null {
  const code = clean(subsection);
  return isSubsectionCode(code) ? SUBSECTION_CODES[code].section : null;
}

/** The label for a subsection code, or null when the IRS does not define it. */
export function subsectionLabel(subsection: string | null | undefined): string | null {
  const code = clean(subsection);
  return isSubsectionCode(code) ? SUBSECTION_CODES[code].label : null;
}

/** The classification description for a subsection and the first CLASSIFICATION digit. */
export function classificationLabel(
  subsection: string | null | undefined,
  classification: string | null | undefined,
): string | null {
  const digit = clean(classification).charAt(0);
  return CLASSIFICATION_CODES[clean(subsection)]?.[digit] ?? null;
}

/**
 * The "Not a charity" sentence for the profile of a 501(c)(4) or 501(c)(6) organization (SPEC 7.3).
 * The classification digit picks the IRS description when it is known; otherwise the sentence
 * names the most common kind. Null for every other subsection.
 */
export function nonCharityNote(
  subsection: string | null | undefined,
  classification?: string | null,
): string | null {
  const code = clean(subsection);
  if (code !== '04' && code !== '06') return null;
  const fallback = code === '04' ? 'social welfare organization' : 'business league';
  const kind = classificationLabel(code, classification)?.toLowerCase() ?? fallback;
  return `Not a charity. A ${SUBSECTION_CODES[code].section} ${kind}.`;
}

/** The NTEE major group letter from an NTEE_CD value such as "A680", or null when absent or unknown. */
export function nteeMajorGroup(ntee: string | null | undefined): NteeMajorGroup | null {
  const letter = clean(ntee).charAt(0).toUpperCase();
  return Object.hasOwn(NTEE_MAJOR_GROUPS, letter) ? (letter as NteeMajorGroup) : null;
}
