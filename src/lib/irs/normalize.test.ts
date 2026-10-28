import { describe, expect, it } from 'vitest';
import {
  baseSlug,
  digitsEin,
  displayName,
  formatEin,
  kebab,
  nullIfEmpty,
  parseAmount,
  rulingYear,
  zip5,
} from './normalize';

describe('displayName', () => {
  it.each([
    ['NEW WEST SYMPHONY ASSOCIATION', 'New West Symphony Association'],
    ['STARTUP VENTURA', 'Startup Ventura'],
    ['YMCA OF VENTURA COUNTY', 'YMCA of Ventura County'],
    ['ST JOHNS REGIONAL MEDICAL CENTER FOUNDATION', 'St Johns Regional Medical Center Foundation'],
    ['THE ARC OF VENTURA COUNTY', 'The Arc of Ventura County'],
    ['FOOD SHARE INC', 'Food Share Inc'],
    ['CONEJO VALLEY LITTLE LEAGUE', 'Conejo Valley Little League'],
    ['LUCAS LILLEY INC', 'Lucas Lilley Inc'],
    ['WAYMAKERS,INCORPORATED', 'Waymakers, Incorporated'],
    [
      'PTA CALIFORNIA CONGRESS OF PARENTS TEACHERS & STUDENTS INC',
      'PTA California Congress of Parents Teachers & Students Inc',
    ],
    ['4-H CLUBS & AFFILIATED 4-H ORGANIZATIONS', '4-H Clubs & Affiliated 4-H Organizations'],
    ['CAMARILLO HOSPICE', 'Camarillo Hospice'],
    ['SMITH FAMILY TR', 'Smith Family Tr'],
    ['OXNARD RESCUE MISSION LLC', 'Oxnard Rescue Mission LLC'],
    ['SOCIEDAD DE LA FAMILIA Y DEL PUEBLO', 'Sociedad de la Familia y del Pueblo'],
    ['DE LA GUERRA FOUNDATION', 'De la Guerra Foundation'],
    ["CHILDREN'S HOSPITAL AUXILIARY", "Children's Hospital Auxiliary"],
    ["O'BRIEN FAMILY FOUNDATION", "O'Brien Family Foundation"],
    ['MCDONALD HOUSE CHARITIES', 'McDonald House Charities'],
    ['SIMI VALLEY ASSN FOR THE ARTS', 'Simi Valley Assn for the Arts'],
    ['CHAPTER 3RD DISTRICT', 'Chapter 3rd District'],
    ['VOLUME II SOCIETY', 'Volume II Society'],
    ['BOYS & GIRLS CLUB (FORMERLY BOYS CLUB)', 'Boys & Girls Club (Formerly Boys Club)'],
    ['NAVY MARINE CORPS RELIEF SOCIETY', 'Navy Marine Corps Relief Society'],
    ['AMERICAN LEGION POST 48', 'American Legion Post 48'],
    ['J & B FUND', 'J & B Fund'],
    ['DVM FOUNDATION', 'DVM Foundation'],
    ['  VENTURA   COUNTY   COMMUNITY  FOUNDATION ', 'Ventura County Community Foundation'],
    ['MY FATHERS HOUSE OF LOVE MINISTRIES LTD', 'My Fathers House of Love Ministries LTD'],
    ['EASTERN SKY THEATRE COMPANY', 'Eastern Sky Theatre Company'],
    ['PATHWAYS BY ENGAGE', 'Pathways by Engage'],
    ['RHYTHM & MELODIES', 'Rhythm & Melodies'],
    ['LYNN RANCH PROPERTY OWNERS ASSOCIATION', 'Lynn Ranch Property Owners Association'],
    ['CSEA-SANTA PAULA CHAPTER', 'CSEA-Santa Paula Chapter'],
    ['DAY BY DAY BRAND', 'Day by Day Brand'],
    ['US-CHINA GUANGDONG CHAMBER OF COMMERCE', 'US-China Guangdong Chamber of Commerce'],
    ['PANGASINAN BROTHERHOOD-USA INC', 'Pangasinan Brotherhood-USA Inc'],
    ['SIMI VALLEY-CA CHAPTER', 'Simi Valley-CA Chapter'],
    ['MULTI-CULTURAL EDUCATIONAL FOUNDATION', 'Multi-Cultural Educational Foundation'],
    ['IGLESIA DE CRISTO BETH-EL INC', 'Iglesia de Cristo Beth-El Inc'],
    ['AFL-CIO LOCAL 12', 'AFL-CIO Local 12'],
    ['BOYS/GIRLS CLUB OF OJAI', 'Boys/Girls Club of Ojai'],
  ])('%s', (input, expected) => {
    expect(displayName(input)).toBe(expected);
  });

  it('returns an empty string for nothing', () => {
    expect(displayName('')).toBe('');
    expect(displayName(null)).toBe('');
    expect(displayName(undefined)).toBe('');
  });

  it('never invents an apostrophe', () => {
    expect(displayName('ST JOHNS')).not.toContain("'");
    expect(displayName('CHILDRENS HOME')).toBe('Childrens Home');
  });
});

describe('EIN helpers', () => {
  it('normalizes to nine digits', () => {
    expect(digitsEin('770406042')).toBe('770406042');
    expect(digitsEin('39-2204612')).toBe('392204612');
    expect(digitsEin('12345')).toBe('000012345');
    expect(digitsEin(2296179)).toBe('002296179');
    expect(digitsEin(' 77 0406042 ')).toBe('770406042');
    expect(digitsEin('')).toBe('');
    expect(digitsEin(null)).toBe('');
  });

  it('formats as the IRS prints it', () => {
    expect(formatEin('770406042')).toBe('77-0406042');
    expect(formatEin('392204612')).toBe('39-2204612');
    expect(formatEin('2296179')).toBe('00-2296179');
  });
});

describe('rulingYear', () => {
  it('reads YYYYMM', () => {
    expect(rulingYear('199601')).toBe(1996);
    expect(rulingYear('202507')).toBe(2025);
    expect(rulingYear(' 196204 ')).toBe(1962);
  });

  it('is null for empty or impossible values', () => {
    expect(rulingYear('')).toBeNull();
    expect(rulingYear('000000')).toBeNull();
    expect(rulingYear('199613')).toBeNull();
    expect(rulingYear('1996')).toBeNull();
    expect(rulingYear(null)).toBeNull();
    expect(rulingYear(undefined)).toBeNull();
  });
});

describe('zip5', () => {
  it('keeps the first five digits of a ZIP or ZIP+4', () => {
    expect(zip5('91362-2914')).toBe('91362');
    expect(zip5('93003')).toBe('93003');
    expect(zip5('93003-0000')).toBe('93003');
    expect(zip5('930031857')).toBe('93003');
    expect(zip5(' 93023 ')).toBe('93023');
  });

  it('is null for anything shorter or not numeric', () => {
    expect(zip5('9136')).toBeNull();
    expect(zip5('')).toBeNull();
    expect(zip5('ABCDE')).toBeNull();
    expect(zip5(null)).toBeNull();
  });
});

describe('slugs', () => {
  it('build kebab name plus kebab city', () => {
    expect(baseSlug('New West Symphony Association', 'Thousand Oaks')).toBe(
      'new-west-symphony-association-thousand-oaks',
    );
    expect(baseSlug('Startup Ventura', 'Ventura')).toBe('startup-ventura-ventura');
    expect(baseSlug('Boys & Girls Club', 'Newbury Park (Thousand Oaks)')).toBe(
      'boys-and-girls-club-newbury-park-thousand-oaks',
    );
    expect(baseSlug("Children's Fund", null)).toBe('children-s-fund');
    expect(kebab('  A -- B  ')).toBe('a-b');
  });
});

describe('parseAmount', () => {
  it('reads whole and negative dollars and treats blanks as null', () => {
    expect(parseAmount('1916153')).toBe(1916153);
    expect(parseAmount('0')).toBe(0);
    expect(parseAmount('-1200')).toBe(-1200);
    expect(parseAmount('1,916,153')).toBe(1916153);
    expect(parseAmount('')).toBeNull();
    expect(parseAmount('   ')).toBeNull();
    expect(parseAmount('n/a')).toBeNull();
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount(undefined)).toBeNull();
  });
});

describe('nullIfEmpty', () => {
  it('turns blanks into null', () => {
    expect(nullIfEmpty('')).toBeNull();
    expect(nullIfEmpty('  ')).toBeNull();
    expect(nullIfEmpty(' A680 ')).toBe('A680');
    expect(nullIfEmpty(undefined)).toBeNull();
  });
});
