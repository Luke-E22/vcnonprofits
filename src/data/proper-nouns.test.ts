import { describe, expect, it } from 'vitest';

import { CITIES, POSTAL_PLACE_NAMES } from './cities';
import { ACRONYMS, CONTEXTUAL_NAMES, PROPER_NOUNS } from './proper-nouns';

describe('proper nouns', () => {
  it('holds every county place', () => {
    for (const city of CITIES) expect(PROPER_NOUNS).toContain(city);
    const lower = new Set(PROPER_NOUNS.map((name) => name.toLowerCase()));
    for (const key of Object.keys(POSTAL_PLACE_NAMES)) {
      expect(lower.has(key.toLowerCase()), key).toBe(true);
    }
    expect(PROPER_NOUNS).toContain('Newbury Park');
  });

  it('holds the names the import depends on', () => {
    for (const name of [
      'Ventura County',
      'California',
      'United States',
      'America',
      'Monday',
      'January',
      'God',
      'Jesus',
      'Christ',
      'Bible',
      'Gospel',
      'Christian',
      'Catholic',
      'Jewish',
      'Muslim',
      'Latino',
      'Hispanic',
      'Native American',
      'Chumash',
      'Boy Scouts of America',
      'Girl Scouts',
      'Rotary',
      'Kiwanis',
      'Lions Club',
      'American Legion',
      'Habitat for Humanity',
      'Red Cross',
      'Little League',
      '4-H',
      'Channel Islands',
      'Santa Clara River',
      'Conejo Valley',
      'Oxnard Plain',
      'Los Angeles',
      'Santa Barbara',
      'Malibu',
    ]) {
      expect(PROPER_NOUNS, name).toContain(name);
    }
    for (const name of [
      'YMCA',
      'YWCA',
      'VFW',
      'PTA',
      'PTO',
      'AYSO',
      'FFA',
      'HIV',
      'PTSD',
      'LGBTQ',
    ]) {
      expect(ACRONYMS, name).toContain(name);
    }
    for (const name of ['CPR', 'ESL', 'GED', 'USA', 'K-12', 'CARF', 'TV', 'FY', 'FYE', 'DJs']) {
      expect(ACRONYMS, name).toContain(name);
    }
    for (const name of [
      'Humane Society',
      'Relay for Life',
      'TikTok',
      'West Coast',
      'San Luis Obispo County',
      'Santa Paula Creek',
      'Simi Valley Police Department',
      'Old and New Testaments',
      'Fish and Wildlife Service',
      'Knights of Columbus Council',
      'Al-Anon Information Service',
      'Little League Baseball',
      'Girl Scout Leadership Experience',
      'Ronald McDonald Family Room',
    ]) {
      expect(PROPER_NOUNS, name).toContain(name);
    }
    const contextual = CONTEXTUAL_NAMES.map((entry) => entry.name);
    for (const name of ['US', 'AIDS', 'STEM']) expect(contextual, name).toContain(name);
  });

  it('spells each name one way', () => {
    const spellings = new Map<string, Set<string>>();
    for (const name of [...PROPER_NOUNS, ...ACRONYMS]) {
      const key = name.toLowerCase();
      spellings.set(key, (spellings.get(key) ?? new Set()).add(name));
    }
    for (const [key, spelled] of spellings) expect(spelled.size, key).toBe(1);
  });

  it('keeps an everyday word out of the plain lists', () => {
    for (const name of [
      'Army',
      'Arm',
      'Rainbow',
      'Perk',
      'Rise',
      'Insight',
      'Bumblebee',
      'Infant Massage',
      'Family to Family',
    ]) {
      expect(PROPER_NOUNS, name).not.toContain(name);
    }
    for (const name of ['Army', 'Rainbow', 'PERK', 'Insight', 'Infant Massage']) {
      expect(
        CONTEXTUAL_NAMES.map((entry) => entry.name),
        name,
      ).toContain(name);
    }
  });

  it('holds no dash the site does not allow', () => {
    for (const name of [...PROPER_NOUNS, ...ACRONYMS]) {
      expect(name, name).not.toMatch(/[\u2012-\u2015\u2212]/);
    }
  });

  it('holds no acronym that is an everyday word without context', () => {
    const everyday = new Set([
      'US',
      'AIDS',
      'STEM',
      'STEAM',
      'LA',
      'MAY',
      'MARCH',
      'SUN',
      'DARE',
      'PERK',
      'RISE',
      'CARE',
      'CHEST',
      'ARM',
    ]);
    for (const name of ACRONYMS) expect(everyday.has(name), name).toBe(false);
  });

  it('spells each entry so it can be restored from any case', () => {
    for (const name of [...PROPER_NOUNS, ...ACRONYMS]) {
      expect(name.trim(), name).toBe(name);
      expect(name, name).not.toMatch(/\s{2,}/);
    }
  });

  it('uses context patterns that can run more than once', () => {
    for (const { name, where } of CONTEXTUAL_NAMES) {
      expect(where.global, name).toBe(true);
    }
  });
});
