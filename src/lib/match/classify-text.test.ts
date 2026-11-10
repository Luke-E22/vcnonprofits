import { describe, expect, it } from 'vitest';
import { CAUSE_KEYS, type CauseKey } from '@/data/cause-areas';
import {
  BENEFICIARY_LEXICON,
  BLOCKED_PHRASES,
  CAUSE_BLOCKED_PHRASES,
  CAUSE_LEXICON,
  CONTEXT_WORDS,
  DEFINING_NAMES,
  GIVING_LEXICON,
  HORIZON_LEXICON,
  type TieredPhrases,
} from './classify-lexicon';
import {
  classifyOrganizationText,
  explainClassification,
  isSeedVector,
  type ClassifiedText,
} from './classify-text';
import {
  CAUSE_AREA_MIN_WEIGHT,
  FOUNDING_PARTNER_VECTORS,
  NEW_WEST_SYMPHONY_EIN,
  seedVectorFromNtee,
} from './vectors';
import { DIMENSION_KEYS, type MatchVector } from './types';

/** The Z "Unknown" row: the seed an organization with no NTEE code carries. */
const UNKNOWN_SEED = seedVectorFromNtee(null, null);

interface TextFixture {
  name: string;
  mission?: string | null;
  programs?: readonly string[];
  seed?: MatchVector;
}

function classify(fixture: TextFixture): ClassifiedText | null {
  return classifyOrganizationText({
    name: fixture.name,
    mission: fixture.mission ?? null,
    programs: fixture.programs ?? [],
    seed: fixture.seed ?? UNKNOWN_SEED,
  });
}

/** The result, for a fixture that is expected to classify. */
function classified(fixture: TextFixture): ClassifiedText {
  const result = classify(fixture);
  if (!result) throw new Error(`expected a classification for ${fixture.name}`);
  return result;
}

function weight(result: ClassifiedText, cause: CauseKey): number {
  return result.vector[`cause.${cause}`];
}

function primary(result: ClassifiedText): CauseKey {
  return CAUSE_KEYS.reduce((best, key) =>
    weight(result, key) > weight(result, best) ? key : best,
  );
}

describe('the traps', () => {
  describe('education and community are weak generic words', () => {
    it('finds nothing in boilerplate', () => {
      expect(
        classify({
          name: 'Valley Helpers',
          mission:
            'Organized exclusively for charitable and educational purposes in the community.',
          programs: ['Educational activities for the community.'],
        }),
      ).toBeNull();
    });

    it('does not let the word education beat the IRS category', () => {
      const seed = seedVectorFromNtee('P20', 10_000);
      expect(classify({ name: 'Hope Foundation', mission: 'Education', seed })).toBeNull();
    });

    it('does not classify on education alone even when the IRS calls it education', () => {
      const seed = seedVectorFromNtee('B90', 10_000);
      expect(classify({ name: 'Bossman Roots', mission: 'Education', seed })).toBeNull();
    });

    it('lets the generic word support a cause with real evidence behind it', () => {
      const seed = seedVectorFromNtee('B20', 10_000);
      const result = classified({
        name: 'Oak Grove School',
        mission: 'Providing a quality education to students.',
        seed,
      });
      expect(primary(result)).toBe('education');
    });

    it('does not read a community word as a civic cause', () => {
      const result = classified({
        name: 'Community Hospice',
        mission: 'Hospice care for the community and the communities around it.',
        seed: seedVectorFromNtee('E70', 10_000),
      });
      expect(primary(result)).toBe('health');
      expect(weight(result, 'community_civic')).toBe(0);
    });

    it('does not count an unrelated program mention of the word education', () => {
      const result = classified({
        name: 'Ventura Humane Society',
        mission: 'Shelter and adoption for dogs and cats, with humane education in the community.',
      });
      expect(primary(result)).toBe('animals');
      expect(weight(result, 'education')).toBe(0);
    });
  });

  describe('senior', () => {
    it('is a school in senior high school', () => {
      const result = classified({ name: 'Hueneme Senior High School Band Boosters' });
      expect(weight(result, 'seniors')).toBe(0);
      expect(result.vector['beneficiary.seniors']).toBe(0);
      expect(primary(result)).toBe('education');
    });

    it('is a student in graduating seniors', () => {
      const result = classified({
        name: 'Memorial Scholarship Fund',
        mission: 'Scholarships for graduating seniors at Pacifica High School.',
      });
      expect(weight(result, 'seniors')).toBe(0);
      expect(result.vector['beneficiary.seniors']).toBe(0);
      expect(primary(result)).toBe('education');
    });

    it('is a job title in senior staff', () => {
      expect(
        classify({
          name: 'Ventura Partners',
          mission: 'Support for our senior staff and leaders.',
        }),
      ).toBeNull();
    });

    it('is an older adult in a senior center', () => {
      const result = classified({
        name: 'Oxnard Senior Center',
        mission: 'Meals and rides for seniors.',
      });
      expect(primary(result)).toBe('seniors');
      expect(result.vector['beneficiary.seniors']).toBeGreaterThan(0);
    });

    it('is an older dog in an animal filing', () => {
      const result = classified({
        name: 'Second Chance Dog Rescue',
        mission: 'We rescue dogs and cats, mostly seniors.',
      });
      expect(primary(result)).toBe('animals');
      expect(result.vector['beneficiary.seniors']).toBe(0);
    });
  });

  describe('shelter and food for animals', () => {
    it('reads shelter and food as animal care when animals lead the text', () => {
      const result = classified({
        name: 'Paws Sanctuary',
        mission: 'Food, shelter and veterinary care for abandoned dogs and cats.',
      });
      expect(primary(result)).toBe('animals');
      expect(weight(result, 'basic_needs')).toBe(0);
    });

    it('reads shelter as housing for people otherwise', () => {
      const result = classified({
        name: 'Family Refuge',
        mission: 'Emergency shelter and meals for homeless families.',
      });
      expect(primary(result)).toBe('basic_needs');
      expect(weight(result, 'animals')).toBe(0);
    });

    it('keeps human food work when animals are a side program', () => {
      const result = classified({
        name: 'Good Hands',
        mission: 'Food pantry and groceries for families in need.',
        programs: ['Groceries and food delivered weekly.', 'Some help with pet food.'],
      });
      expect(primary(result)).toBe('basic_needs');
    });

    it('sends animal in animal shelter to animals', () => {
      const result = classified({
        name: 'Friends of the County Animal Shelter',
        mission: 'Volunteers supporting the animal shelter.',
      });
      expect(primary(result)).toBe('animals');
      expect(weight(result, 'basic_needs')).toBe(0);
    });

    it('sends homeless animals to animals', () => {
      const result = classified({
        name: 'Healthcare for Homeless Animals',
        mission: 'Medical care for homeless, stray and neglected animals.',
        seed: seedVectorFromNtee('D20', 10_000),
      });
      expect(primary(result)).toBe('animals');
      expect(weight(result, 'basic_needs')).toBe(0);
      expect(weight(result, 'health')).toBe(0);
    });
  });

  describe('rescue needs context', () => {
    it('says nothing alone', () => {
      expect(classify({ name: 'Rescue Project', mission: 'We rescue lives.' })).toBeNull();
    });

    it('is animal work beside animal words', () => {
      expect(primary(classified({ name: 'Rescue Project', mission: 'We rescue dogs.' }))).toBe(
        'animals',
      );
    });

    it('is public safety in search and rescue', () => {
      const result = classified({
        name: 'County Search and Rescue',
        mission: 'Volunteer search and rescue teams.',
      });
      expect(primary(result)).toBe('community_civic');
      expect(weight(result, 'animals')).toBe(0);
    });

    it('is homeless services in a rescue mission', () => {
      const result = classified({
        name: 'Ventura Rescue Mission',
        mission: 'Meals and beds for people experiencing homelessness.',
      });
      expect(primary(result)).toBe('basic_needs');
    });
  });

  describe('foundation means nothing', () => {
    it('leaves a name that is only a family foundation to its seed', () => {
      expect(classify({ name: 'The Harris Family Foundation' })).toBeNull();
    });

    it('does not change what a name says', () => {
      const plain = classified({ name: 'Conejo Hospital' });
      const withFoundation = classified({ name: 'Conejo Hospital Foundation' });
      expect(withFoundation.vector).toEqual(plain.vector);
    });
  });

  describe('children', () => {
    it('is a beneficiary, not a health cause partner', () => {
      const result = classified({
        name: 'Valley Pediatric Clinic',
        mission: 'Free medical care for children.',
      });
      expect(primary(result)).toBe('health');
      expect(weight(result, 'youth')).toBe(0);
      expect(result.vector['beneficiary.children']).toBeGreaterThan(0);
    });

    it('does not make a youth organization on its own', () => {
      expect(classify({ name: 'Bright Days', mission: 'Help for children.' })).toBeNull();
    });

    it('supports the youth cause when the text has real youth evidence', () => {
      const result = classified({
        name: 'Summer Bridge',
        mission: 'Mentoring and youth development for children in Oxnard.',
      });
      expect(primary(result)).toBe('youth');
    });

    it('supports the youth cause when the IRS says youth', () => {
      const seed = seedVectorFromNtee('O50', 10_000);
      expect(classify({ name: 'Bright Days', mission: 'Help for children.', seed })).toBeNull();
      const result = classified({
        name: 'Bright Days',
        mission: 'Mentoring for children.',
        seed,
      });
      expect(primary(result)).toBe('youth');
    });
  });

  describe('school booster clubs and PTAs', () => {
    it('reads a PTA as education', () => {
      const result = classified({
        name: 'Oak Hills Elementary School PTA',
        mission: 'Child advocacy in promoting the welfare of children and youth.',
      });
      expect(primary(result)).toBe('education');
      expect(result.vector['beneficiary.children']).toBeGreaterThan(0);
    });

    it('reads a parent group under the state PTA name as education', () => {
      const result = classified({
        name: 'PTA California Congress of Parents Teachers & Students Inc',
      });
      expect(primary(result)).toBe('education');
    });

    it('reads a school booster club as education or youth', () => {
      for (const name of [
        'Westlake High School Football Booster Club',
        'Royal Aquatics Boosters',
        'Fillmore Athletic Booster Club',
      ]) {
        expect(['education', 'youth']).toContain(primary(classified({ name })));
      }
    });

    it('gives a band booster club an arts weight', () => {
      const result = classified({
        name: 'Oxnard High School Band Boosters',
        mission: 'Music, instruments and uniforms for the marching band.',
      });
      expect(weight(result, 'arts_culture')).toBeGreaterThan(0);
      expect(['education', 'arts_culture']).toContain(primary(result));
    });
  });

  describe('sports leagues', () => {
    it('are youth even with an unrelated seed', () => {
      for (const name of [
        'Conejo Valley Little League',
        'Camarillo Girls Softball Association',
        'Ventura Soccer League',
      ]) {
        const result = classified({ name, seed: seedVectorFromNtee('P20', 10_000) });
        expect(primary(result)).toBe('youth');
      }
    });

    it('count the kids they serve', () => {
      const result = classified({
        name: 'Simi Youth Baseball',
        mission: 'Baseball for boys and girls.',
      });
      expect(result.vector['beneficiary.children']).toBeGreaterThan(0);
    });
  });

  describe('churches', () => {
    it('go to community and civic life', () => {
      const result = classified({
        name: 'Grace Community Church',
        mission: 'Worship and the teaching of the Bible.',
        seed: seedVectorFromNtee('X21', 10_000),
      });
      expect(primary(result)).toBe('community_civic');
      expect(result.causeAreas[0]).toBe('community_civic');
    });

    it('stay churches when they run a pantry', () => {
      const result = classified({
        name: 'First Baptist Church of Ojai',
        mission: 'Worship, a food pantry and meals for the hungry.',
        programs: ['Food pantry', 'Emergency assistance'],
      });
      expect(primary(result)).toBe('community_civic');
      expect(weight(result, 'basic_needs')).toBeGreaterThan(0);
    });

    it('keep a faith-based program for the homeless under what it does', () => {
      const result = classified({
        name: 'Spirit of Santa Paula',
        mission: 'Serve the homeless and hungry through food, shelter and faith.',
        seed: seedVectorFromNtee('X20', 10_000),
      });
      expect(primary(result)).toBe('basic_needs');
    });
  });

  describe('veterans', () => {
    it('fall under basic needs when the work is housing and meals', () => {
      const result = classified({
        name: 'Help for Heroes',
        mission: 'Housing and meals for homeless veterans.',
        seed: seedVectorFromNtee('W30', 10_000),
      });
      expect(primary(result)).toBe('basic_needs');
      expect(result.vector['beneficiary.adults_families']).toBeGreaterThan(0);
    });

    it('fall under community and civic life when the work is honoring service', () => {
      const result = classified({
        name: 'Ventura Veterans Memorial Foundation',
        mission: 'Honoring veterans through the memorial and civic ceremonies.',
      });
      expect(primary(result)).toBe('community_civic');
    });
  });

  describe('community associations and service clubs', () => {
    it('read a homeowners association as community and civic life', () => {
      expect(primary(classified({ name: 'Deerfield Homeowners Association' }))).toBe(
        'community_civic',
      );
    });

    it('read a Rotary club as community and civic life even when it funds scholarships', () => {
      const result = classified({
        name: 'Rotary Club of Ojai',
        mission: 'Scholarships for students and grants to local schools.',
        programs: ['Scholarships', 'High school awards', 'Youth programs'],
      });
      expect(primary(result)).toBe('community_civic');
      expect(weight(result, 'education')).toBeGreaterThan(0);
    });

    it('read a service club foundation the same way', () => {
      expect(primary(classified({ name: 'Kiwanis Club of Camarillo Foundation' }))).toBe(
        'community_civic',
      );
    });

    it('do not capture a housing organization that happens to say association', () => {
      const result = classified({
        name: 'Mariposa Senior Association',
        mission: 'Affordable housing for low income elderly persons.',
      });
      expect(result.causeAreas).toContain('basic_needs');
      expect(result.causeAreas).toContain('seniors');
    });
  });
});

describe('the vector', () => {
  const EVERYTHING_MISSION =
    'Scholarships, youth mentoring, a food bank, a clinic, a museum, an animal shelter, ' +
    'wetland conservation and job training.';
  const FOOD_BANK: TextFixture = {
    name: 'Oxnard Food Bank',
    mission: 'A food bank and soup kitchen serving hungry families in need.',
    programs: ['Weekly groceries and meals', 'Emergency food for seniors'],
    seed: seedVectorFromNtee('K31', 250_000),
  };

  it('puts the strongest cause at 1 and keeps the others below it', () => {
    const result = classified({
      name: 'Valley Harvest',
      mission: 'Food bank, housing assistance and job training for families.',
      programs: ['Workforce development', 'Food pantry', 'Rental assistance'],
    });
    expect(Math.max(...CAUSE_KEYS.map((key) => weight(result, key)))).toBe(1);
    expect(primary(result)).toBe('basic_needs');
    expect(weight(result, 'economic_opportunity')).toBeGreaterThan(0);
    expect(weight(result, 'economic_opportunity')).toBeLessThan(1);
  });

  it('stays clean: no more than four causes, none under the floor', () => {
    const result = classified({
      name: 'Everything Center',
      mission: EVERYTHING_MISSION,
      programs: ['Senior center meals', 'Church outreach'],
    });
    const present = CAUSE_KEYS.filter((key) => weight(result, key) > 0);
    expect(present.length).toBeLessThanOrEqual(4);
    for (const key of present) expect(weight(result, key)).toBeGreaterThanOrEqual(0.3);
  });

  it('follows the text past the IRS category', () => {
    const result = classified({
      name: 'Conejo Youth Basketball Association',
      mission: 'A basketball league for the youth of our community.',
      seed: seedVectorFromNtee('P20', 10_000),
    });
    expect(primary(result)).toBe('youth');
    expect(weight(result, 'basic_needs')).toBe(0);
  });

  it('uses the seed as a light prior to settle a near-tie', () => {
    const text = {
      name: 'Harmony House',
      mission: 'Music and a school.',
    };
    expect(primary(classified({ ...text, seed: seedVectorFromNtee('A68', 10_000) }))).toBe(
      'arts_culture',
    );
    expect(primary(classified({ ...text, seed: seedVectorFromNtee('B20', 10_000) }))).toBe(
      'education',
    );
  });

  it('never adds a cause from the seed alone', () => {
    const result = classified({
      name: 'Ojai Raptor Center',
      mission: 'Care and rehabilitation for injured birds and animals.',
      seed: seedVectorFromNtee('E20', 10_000),
    });
    expect(weight(result, 'health')).toBe(0);
    expect(primary(result)).toBe('animals');
  });

  it('keeps giving.money at 1 and leaves size exactly as seeded', () => {
    const seed = seedVectorFromNtee('K31', 2_500_000);
    const result = classified({ ...FOOD_BANK, seed });
    expect(result.vector['giving.money']).toBe(1);
    expect(result.vector['size.small']).toBe(seed['size.small']);
    expect(result.vector['size.established']).toBe(seed['size.established']);
  });

  it('leaves giving.time and giving.events at the default without evidence', () => {
    const result = classified(FOOD_BANK);
    expect(result.vector['giving.time']).toBe(0.5);
    expect(result.vector['giving.events']).toBe(0.5);
  });

  it('raises giving.time and giving.events on evidence, and only upward', () => {
    const result = classified({
      name: 'Ojai Music Festival',
      mission: 'An annual concert series run by volunteers, with a gala and a silent auction.',
      programs: ['Volunteer opportunities for docents and ushers'],
      seed: seedVectorFromNtee('A68', 500_000),
    });
    expect(result.vector['giving.time']).toBeGreaterThan(0.5);
    expect(result.vector['giving.events']).toBeGreaterThan(0.5);
    expect(result.vector['giving.time']).toBeLessThanOrEqual(0.9);
    expect(result.vector['giving.events']).toBeLessThanOrEqual(0.9);
  });

  it('keeps beneficiary and horizon as seeded when the text has no signal for them', () => {
    const seed = seedVectorFromNtee('E22', 500_000);
    const result = classified({ name: 'Ojai Valley Hospital Auxiliary', seed });
    expect(result.vector['beneficiary.adults_families']).toBe(seed['beneficiary.adults_families']);
    expect(result.vector['horizon.relief']).toBe(seed['horizon.relief']);
  });

  it('takes beneficiary and horizon from the text when it has signal', () => {
    const seed = seedVectorFromNtee('E22', 500_000);
    const result = classified({
      name: 'Valley Clinic',
      mission: 'Free crisis counseling and meals for seniors and homebound elderly people.',
      seed,
    });
    expect(result.vector['beneficiary.seniors']).toBeGreaterThan(0);
    expect(result.vector['beneficiary.adults_families']).toBe(0);
    expect(result.vector['horizon.relief']).toBeGreaterThan(0);
  });

  it('lists cause areas at or above the minimum weight, strongest first, at most three', () => {
    const result = classified({
      name: 'Everything Center',
      mission: EVERYTHING_MISSION,
    });
    expect(result.causeAreas.length).toBeLessThanOrEqual(3);
    for (const area of result.causeAreas) {
      expect(weight(result, area)).toBeGreaterThanOrEqual(CAUSE_AREA_MIN_WEIGHT);
    }
    const weights = result.causeAreas.map((area) => weight(result, area));
    expect([...weights].sort((a, b) => b - a)).toEqual(weights);
  });

  it('reports the evidence behind the strongest cause', () => {
    expect(classified(FOOD_BANK).evidence).toBeGreaterThanOrEqual(3);
  });

  it('returns only a vector with every dimension', () => {
    const result = classified(FOOD_BANK);
    expect(Object.keys(result.vector).sort()).toEqual([...DIMENSION_KEYS].sort());
  });
});

describe('too little signal', () => {
  it('returns null for no text at all', () => {
    expect(classify({ name: '' })).toBeNull();
    expect(classify({ name: '', mission: '   ', programs: ['', 'N/A'] })).toBeNull();
  });

  it('returns null when the text only has generic words', () => {
    expect(
      classify({
        name: 'Friends United',
        mission: 'To provide services and support to people in our community.',
        programs: ['Programs'],
      }),
    ).toBeNull();
  });

  it('will not let one medium word in the name overturn the IRS category', () => {
    expect(
      classify({
        name: 'Rock Tree Sky',
        mission: 'A learning community.',
        seed: seedVectorFromNtee('O50', 10_000),
      }),
    ).toBeNull();
  });

  it('needs more to overturn the IRS category than to agree with it', () => {
    const programs = ['Scholarships'];
    expect(
      classify({ name: 'Bright Futures', programs, seed: seedVectorFromNtee('P20', 10_000) }),
    ).toBeNull();
    expect(
      primary(
        classified({ name: 'Bright Futures', programs, seed: seedVectorFromNtee('B82', 10_000) }),
      ),
    ).toBe('education');
  });

  it('treats a filing that says nothing as nothing', () => {
    expect(classify({ name: 'Ventura Partners', mission: 'SEE SCHEDULE O' })).toBeNull();
  });
});

describe('matching', () => {
  it('is whole words only', () => {
    expect(classify({ name: 'Smart Catalog Partners', mission: 'Startling results.' })).toBeNull();
  });

  it('is case-insensitive', () => {
    const lower = classified({ name: 'Ojai Valley Humane Society', mission: 'dogs and cats' });
    const upper = classified({ name: 'OJAI VALLEY HUMANE SOCIETY', mission: 'DOGS AND CATS' });
    expect(upper).toEqual(lower);
  });

  it('reads through hyphens, ampersands and apostrophes', () => {
    expect(primary(classified({ name: 'Boys & Girls Club of Moorpark' }))).toBe('youth');
    expect(primary(classified({ name: 'Low-Income Housing Partners' }))).toBe('basic_needs');
    const withApostrophe = classified({ name: "Women's Crisis Line", mission: "Children's care" });
    expect(withApostrophe.vector['beneficiary.children']).toBeGreaterThan(0);
    expect(withApostrophe.vector['beneficiary.adults_families']).toBeGreaterThan(0);
  });

  it('does not build a phrase across sentence punctuation', () => {
    const hits = explainClassification({
      name: 'Valley Group',
      mission: 'We provide food. Bank accounts are opened for members.',
      programs: [],
    });
    expect(hits.map((hit) => hit.phrase)).not.toContain('food bank(s)');
  });

  it('prefers the longest phrase', () => {
    const hits = explainClassification({
      name: '',
      mission: 'Habitat for Humanity homes and an animal shelter',
      programs: [],
    });
    expect(hits.map((hit) => hit.phrase)).toEqual(['habitat for humanity', 'animal shelter(s)']);
  });

  it('counts a phrase once per field', () => {
    const once = classified({ name: 'A', mission: 'Scholarships.', programs: [] });
    const repeated = classified({
      name: 'A',
      mission: 'Scholarships, scholarships and scholarships.',
      programs: [],
    });
    expect(repeated.evidence).toBe(once.evidence);
  });

  it('gives the name more weight than the mission and the mission more than programs', () => {
    const inName = classified({ name: 'Conejo Hospital' }).evidence;
    const inMission = classified({ name: 'Conejo Partners', mission: 'Hospital.' }).evidence;
    const inPrograms = classified({ name: 'Conejo Partners', programs: ['Hospital.'] }).evidence;
    expect(inName).toBeGreaterThan(inMission);
    expect(inMission).toBeGreaterThan(inPrograms);
  });

  it('caps how much program lines add for one cause', () => {
    const list = [
      'Soup kitchen',
      'Food pantry',
      'Food bank',
      'Food drive',
      'Hunger programs',
      'Food distribution',
    ];
    const capped = classified({ name: 'Valley Group', programs: list }).evidence;
    // Six strong phrases would be 18 points in full; the first 9 count and the rest at a quarter.
    expect(capped).toBe(11.25);
  });
});

describe('stability', () => {
  const FIXTURE = {
    name: 'Casa Pacifica Centers for Children and Families',
    mission: 'Mental health and well-being of children, young adults and families.',
    programs: ['Residential treatment center', 'Transitional housing', 'Foster youth services'],
    seed: seedVectorFromNtee('P30', 5_000_000),
  };

  it('gives the same output for the same input', () => {
    const first = classifyOrganizationText(FIXTURE);
    const second = classifyOrganizationText(FIXTURE);
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('does not change the seed it is given', () => {
    const seed = seedVectorFromNtee('P30', 5_000_000);
    const copy = { ...seed };
    classifyOrganizationText({ ...FIXTURE, seed });
    expect(seed).toEqual(copy);
  });
});

describe('every produced value is within 0..1', () => {
  const SEEDS = [null, 'A20', 'B20', 'D20', 'E20', 'K31', 'N63', 'P20', 'T20', 'X20', 'Z99'].map(
    (code) => seedVectorFromNtee(code, null),
  );
  const TEXTS: TextFixture[] = [
    { name: 'Everything Center', mission: 'Scholarships, a food bank, a clinic and a museum.' },
    { name: 'Ojai Music Festival', mission: 'Concerts, volunteers, a gala and an auction.' },
    { name: 'Paws Rescue', mission: 'Food and shelter for dogs and cats.' },
    { name: 'Rotary Club of Ventura', programs: ['Scholarships', 'Food pantry', 'Youth sports'] },
    { name: 'Senior Center', mission: 'Volunteers run a gala, meals and seniors programs.' },
  ];

  it('holds for every seed and text', () => {
    for (const seed of SEEDS) {
      for (const text of TEXTS) {
        const result = classify({ ...text, seed });
        if (!result) continue;
        for (const key of DIMENSION_KEYS) {
          expect(result.vector[key]).toBeGreaterThanOrEqual(0);
          expect(result.vector[key]).toBeLessThanOrEqual(1);
        }
      }
    }
  });

  it('holds even for a seed with out of range values', () => {
    const seed = { ...seedVectorFromNtee('K31', null), 'giving.time': 4, 'size.small': -2 };
    const result = classified({ name: 'Oxnard Food Bank', mission: 'Food bank.', seed });
    for (const key of DIMENSION_KEYS) {
      expect(result.vector[key]).toBeGreaterThanOrEqual(0);
      expect(result.vector[key]).toBeLessThanOrEqual(1);
    }
  });
});

describe('isSeedVector', () => {
  const seed = seedVectorFromNtee('P20', 10_000);

  it('is true for the seed', () => {
    expect(isSeedVector(seed, seed)).toBe(true);
  });

  it('ignores size', () => {
    const resized = { ...seed, 'size.small': 0, 'size.established': 1 };
    expect(isSeedVector(resized, seed)).toBe(true);
  });

  it('allows a small rounding difference', () => {
    expect(isSeedVector({ ...seed, 'cause.basic_needs': 0.9996 }, seed)).toBe(true);
  });

  it('is false when a non-size dimension moved', () => {
    expect(isSeedVector({ ...seed, 'cause.youth': 0.1 }, seed)).toBe(false);
    expect(isSeedVector({ ...seed, 'giving.time': 0.8 }, seed)).toBe(false);
    expect(isSeedVector({ ...seed, 'horizon.build': 0.5 }, seed)).toBe(false);
  });

  it('is false for anything that is not an object', () => {
    for (const value of [null, undefined, 1, 'seed', true, [], [seed]]) {
      expect(isSeedVector(value, seed)).toBe(false);
    }
  });

  it('is false for a partial vector missing its seeded weights', () => {
    expect(isSeedVector({ 'giving.money': 1 }, seed)).toBe(false);
  });

  it('is false for a vector the text moved off the seed', () => {
    const result = classified({ name: 'Conejo Youth Soccer League', mission: 'Soccer.', seed });
    expect(isSeedVector(result.vector, seed)).toBe(false);
  });

  it('is true when a classification lands exactly on the seed', () => {
    const result = classified({ name: 'Oxnard Food Bank', mission: 'Food bank.', seed });
    expect(isSeedVector(result.vector, seed)).toBe(true);
  });

  it('is false for a hand-set founding partner vector', () => {
    const newWest = FOUNDING_PARTNER_VECTORS[NEW_WEST_SYMPHONY_EIN]!;
    expect(isSeedVector(newWest, seedVectorFromNtee('A69', 1_916_153))).toBe(false);
  });
});

describe('explainClassification', () => {
  it('names the phrases that fired and the field they came from', () => {
    const hits = explainClassification({
      name: 'Oxnard Food Bank',
      mission: 'Scholarships.',
      programs: ['Youth sports'],
    });
    expect(hits).toContainEqual({
      field: 'name',
      phrase: 'food bank(s)',
      keys: ['basic_needs:strong'],
    });
    expect(hits).toContainEqual({
      field: 'mission',
      phrase: 'scholarship(s)',
      keys: ['education:strong'],
    });
    expect(hits.some((hit) => hit.field === 'programs' && hit.phrase === 'youth sports')).toBe(
      true,
    );
  });

  it('marks a word whose meaning waits on the rest of the text', () => {
    const hits = explainClassification({ name: 'Rescue Group', mission: null, programs: [] });
    expect(hits).toEqual([{ field: 'name', phrase: 'rescue(s)', keys: ['context'] }]);
  });
});

describe('the lexicon data', () => {
  const lexicons: Record<string, TieredPhrases>[] = [
    CAUSE_LEXICON,
    BENEFICIARY_LEXICON,
    HORIZON_LEXICON,
    GIVING_LEXICON,
  ];
  const lexiconPhrases = lexicons.flatMap((lexicon) =>
    Object.values(lexicon).flatMap((tiers) => Object.values(tiers).flat()),
  );
  const contextPhrases = CONTEXT_WORDS.flatMap((word) => [...word.phrases]);
  const blocked = [...BLOCKED_PHRASES, ...CAUSE_BLOCKED_PHRASES];
  const defining = Object.values(DEFINING_NAMES).flat();

  it('writes every phrase in lower case without punctuation', () => {
    for (const phrase of [...lexiconPhrases, ...contextPhrases, ...blocked, ...defining]) {
      expect(phrase).toMatch(/^[a-z0-9]+(?:\([a-z]+\))?(?: [a-z0-9]+(?:\([a-z]+\))?)*$/);
    }
  });

  it('never blocks a phrase it also scores', () => {
    const scored = new Set(lexiconPhrases);
    for (const phrase of blocked) expect(scored.has(phrase)).toBe(false);
  });

  it('never lists a context word as a plain cause phrase too', () => {
    const causePhrases = new Set(
      Object.values(CAUSE_LEXICON).flatMap((tiers) => Object.values(tiers).flat()),
    );
    for (const phrase of contextPhrases) expect(causePhrases.has(phrase)).toBe(false);
  });

  it('scores every defining name as a strong phrase for its cause', () => {
    for (const [cause, names] of Object.entries(DEFINING_NAMES)) {
      const strong = new Set(CAUSE_LEXICON[cause as CauseKey].strong);
      for (const name of names) expect(strong.has(name)).toBe(true);
    }
  });
});
