import { describe, expect, it } from 'vitest';

import {
  CITIES,
  CITY_OPTIONS,
  MATCH_CITY_OF_PLACE,
  POSTAL_PLACE_NAMES,
  UNINCORPORATED,
  matchCityOf,
  placesForCityOption,
  type CityOption,
} from './cities';

describe('placesForCityOption', () => {
  const expected: Record<CityOption, string[]> = {
    Camarillo: ['Camarillo'],
    Fillmore: ['Fillmore'],
    Moorpark: ['Moorpark'],
    Ojai: ['Ojai', 'Ojai Valley'],
    Oxnard: ['Oxnard'],
    'Port Hueneme': ['Port Hueneme'],
    'Santa Paula': ['Santa Paula'],
    'Simi Valley': ['Simi Valley'],
    'Thousand Oaks': ['Thousand Oaks', 'Newbury Park (Thousand Oaks)', 'Westlake Village'],
    Ventura: ['Ventura'],
    [UNINCORPORATED]: [
      'Oak Park',
      'Piru',
      'Somis',
      'Casa Conejo',
      'El Rio',
      'Saticoy',
      'Lake Sherwood',
      'Bell Canyon',
      'Santa Rosa Valley',
      'Point Mugu',
    ],
  };

  for (const option of CITY_OPTIONS) {
    it(`lists the places ${option} covers`, () => {
      expect(placesForCityOption(option)).toEqual(expected[option]);
    });
  }

  it('covers every option, and every place is covered by the option matchCityOf names for it', () => {
    expect(Object.keys(expected).sort()).toEqual([...CITY_OPTIONS].sort());
    for (const option of CITY_OPTIONS) {
      for (const place of placesForCityOption(option)) {
        expect(matchCityOf(place), place).toBe(option);
      }
    }
  });

  it('leaves no city_normalized value the IRS import writes uncovered, and covers none twice', () => {
    const written = new Set<string>([...CITIES, ...Object.values(POSTAL_PLACE_NAMES)]);
    const covered = CITY_OPTIONS.flatMap((option) => placesForCityOption(option));
    expect(new Set(covered).size).toBe(covered.length);
    expect([...written].filter((place) => !covered.includes(place))).toEqual([]);
    expect(Object.keys(MATCH_CITY_OF_PLACE).every((place) => covered.includes(place))).toBe(true);
  });

  it('never lists the Unincorporated Ventura County option as a place of its own', () => {
    expect(placesForCityOption(UNINCORPORATED)).not.toContain(UNINCORPORATED);
  });
});
