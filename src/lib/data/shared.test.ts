import { describe, expect, it } from 'vitest';

import {
  canActOn,
  causeKeyOf,
  compareNewsNewestFirst,
  einDigits,
  hasPublicSource,
  hasStoryPage,
  isPublicNews,
  isPublicOrganization,
  isPublicSettingKey,
  isPublishedNews,
  isUuid,
  normalizeNewsParams,
  normalizeSearchParams,
  orderByIds,
  pageRange,
  placesForCityFilter,
  policyStatuses,
  revenueBandOf,
  toMatchResultOrganization,
  toNewsItemWithOrg,
  toOrgCandidate,
  toOrganizationRef,
  uniqueUuids,
  visibleOrganization,
} from './shared';
import { makeNewsItem, makeOrganization } from './test-helpers';
import {
  DIRECTORY_MAX_PAGE_SIZE,
  DIRECTORY_PAGE_SIZE,
  NEWS_MAX_PAGE_SIZE,
  NEWS_PAGE_SIZE,
} from './types';

describe('isUuid and einDigits', () => {
  it('accept only canonical UUIDs', () => {
    expect(isUuid('11111111-1111-4111-8111-111111111111')).toBe(true);
    expect(isUuid('11111111111141118111111111111111')).toBe(false);
    expect(isUuid('../etc/passwd')).toBe(false);
    expect(isUuid(null)).toBe(false);
  });

  it('find nine digits in a search term, dash or no dash', () => {
    expect(einDigits('77-0406042')).toBe('770406042');
    expect(einDigits(' 770406042 ')).toBe('770406042');
    expect(einDigits('7704060')).toBeNull();
    expect(einDigits('food')).toBeNull();
    expect(einDigits(null)).toBeNull();
  });
});

describe('normalizeSearchParams', () => {
  it('applies the defaults', () => {
    expect(normalizeSearchParams({})).toEqual({
      q: '',
      causes: [],
      city: null,
      cities: null,
      verifiedOnly: false,
      size: null,
      page: 1,
      perPage: DIRECTORY_PAGE_SIZE,
    });
  });

  it('trims, maps cause labels to keys, dedupes and clamps paging', () => {
    expect(
      normalizeSearchParams({
        q: '  food ',
        causes: ['Environment', 'environment', ' youth ', ''],
        city: ' Ojai ',
        verifiedOnly: true,
        size: 'over-10m',
        page: -3,
        perPage: 1000,
      }),
    ).toEqual({
      q: 'food',
      causes: ['environment', 'youth'],
      city: 'Ojai',
      cities: ['Ojai', 'Ojai Valley'],
      verifiedOnly: true,
      size: 'Over $10M',
      page: 1,
      perPage: DIRECTORY_MAX_PAGE_SIZE,
    });
    expect(normalizeSearchParams({ page: 2.7, perPage: 0 }).page).toBe(2);
    expect(normalizeSearchParams({ page: 2.7, perPage: 0 }).perPage).toBe(1);
  });

  it('reads a size as a band or a filter value and ignores anything else', () => {
    expect(revenueBandOf('$1M to $5M')).toBe('$1M to $5M');
    expect(revenueBandOf('1m-5m')).toBe('$1M to $5M');
    expect(revenueBandOf('bogus')).toBeNull();
    expect(revenueBandOf('')).toBeNull();
    expect(causeKeyOf('Food, housing and crisis')).toBe('basic_needs');
    expect(causeKeyOf('basic_needs')).toBe('basic_needs');
    expect(causeKeyOf('unknown')).toBe('unknown');
  });
});

describe('placesForCityFilter', () => {
  it('maps a city option to every place it covers', () => {
    expect(placesForCityFilter('Thousand Oaks')).toEqual([
      'Thousand Oaks',
      'Newbury Park (Thousand Oaks)',
      'Westlake Village',
    ]);
    expect(placesForCityFilter(' Ventura ')).toEqual(['Ventura']);
    expect(placesForCityFilter('Unincorporated Ventura County')).toContain('Piru');
  });

  it('reads any other value as one city_normalized place, and blank as no filter', () => {
    expect(placesForCityFilter('Ojai Valley')).toEqual(['Ojai Valley']);
    expect(placesForCityFilter('Piru')).toEqual(['Piru']);
    expect(placesForCityFilter('  ')).toBeNull();
    expect(placesForCityFilter(null)).toBeNull();
    expect(placesForCityFilter(undefined)).toBeNull();
  });
});

describe('normalizeNewsParams and pageRange', () => {
  it('applies the defaults and caps', () => {
    expect(normalizeNewsParams({})).toEqual({
      category: null,
      city: null,
      cities: null,
      coalitionOnly: false,
      page: 1,
      perPage: NEWS_PAGE_SIZE,
    });
    expect(normalizeNewsParams({ category: ' Coalition ', perPage: 999 }).category).toBe(
      'Coalition',
    );
    expect(normalizeNewsParams({ perPage: 999 }).perPage).toBe(NEWS_MAX_PAGE_SIZE);
    expect(normalizeNewsParams({ city: 'Ojai' }).cities).toEqual(['Ojai', 'Ojai Valley']);
  });

  it('turns a page into a PostgREST range', () => {
    expect(pageRange(1, 30)).toEqual({ from: 0, to: 29 });
    expect(pageRange(3, 10)).toEqual({ from: 20, to: 29 });
  });
});

describe('news predicates', () => {
  const now = new Date('2026-10-27T12:00:00Z');

  it('isPublishedNews requires published status and a past date', () => {
    expect(
      isPublishedNews({ status: 'published', published_at: '2026-10-01T00:00:00Z' }, now),
    ).toBe(true);
    expect(
      isPublishedNews({ status: 'published', published_at: '2026-11-01T00:00:00Z' }, now),
    ).toBe(false);
    expect(isPublishedNews({ status: 'published', published_at: null }, now)).toBe(false);
    expect(isPublishedNews({ status: 'draft', published_at: '2026-10-01T00:00:00Z' }, now)).toBe(
      false,
    );
    expect(isPublishedNews({ status: 'hidden', published_at: '2026-10-01T00:00:00Z' }, now)).toBe(
      false,
    );
  });

  it('hasStoryPage is true for member and coalition stories with a slug only', () => {
    expect(hasStoryPage({ source: 'member', external: false, slug: 'a' })).toBe(true);
    expect(hasStoryPage({ source: 'coalition', external: false, slug: 'a' })).toBe(true);
    expect(hasStoryPage({ source: 'rss', external: true, slug: 'a' })).toBe(false);
    expect(hasStoryPage({ source: 'member', external: true, slug: 'a' })).toBe(false);
    expect(hasStoryPage({ source: 'member', external: false, slug: null })).toBe(false);
  });

  it('hasPublicSource keeps coalition items and items whose organization is public', () => {
    const org = { name: 'A', slug: 'a', city_normalized: null };
    expect(hasPublicSource({ source: 'coalition', organization: null })).toBe(true);
    expect(hasPublicSource({ source: 'member', organization: org })).toBe(true);
    expect(hasPublicSource({ source: 'member', organization: null })).toBe(false);
    expect(hasPublicSource({ source: 'rss', organization: null })).toBe(false);
  });

  it('isPublicNews also leaves out a story an admin moderated, whatever its status', () => {
    const org = { name: 'A', slug: 'a', city_normalized: null };
    const story = {
      ...makeNewsItem({ id: 'a', headline: 'a', published_at: '2026-10-01T00:00:00Z' }),
      organization: org,
    };
    expect(isPublicNews(story, now)).toBe(true);
    expect(isPublicNews({ ...story, moderated: true }, now)).toBe(false);
    expect(isPublicNews({ ...story, organization: null }, now)).toBe(false);
    expect(isPublicNews({ ...story, source: 'coalition', organization: null }, now)).toBe(true);
    expect(isPublicNews({ ...story, status: 'hidden' }, now)).toBe(false);
    expect(isPublicNews({ ...story, published_at: '2026-11-01T00:00:00Z' }, now)).toBe(false);
  });

  it('compareNewsNewestFirst orders by published_at, then created_at, then id', () => {
    const a = makeNewsItem({ id: 'a', headline: 'a', published_at: '2026-10-01T00:00:00Z' });
    const b = makeNewsItem({ id: 'b', headline: 'b', published_at: '2026-10-02T00:00:00Z' });
    const c = makeNewsItem({
      id: 'c',
      headline: 'c',
      published_at: '2026-10-02T00:00:00Z',
      created_at: '2026-10-20T00:00:00Z',
    });
    expect([a, b, c].sort(compareNewsNewestFirst).map((item) => item.id)).toEqual(['c', 'b', 'a']);
  });
});

describe('row shaping', () => {
  it('toOrganizationRef reads an object, a one-element array or nothing', () => {
    expect(toOrganizationRef({ name: 'A', slug: 'a', city_normalized: 'Ojai' })).toEqual({
      name: 'A',
      slug: 'a',
      city_normalized: 'Ojai',
    });
    expect(toOrganizationRef([{ name: 'A', slug: 'a' }])).toEqual({
      name: 'A',
      slug: 'a',
      city_normalized: null,
    });
    expect(toOrganizationRef(null)).toBeNull();
    expect(toOrganizationRef({ name: 'A' })).toBeNull();
  });

  it('toNewsItemWithOrg moves the embedded organization onto organization', () => {
    const row = {
      ...makeNewsItem({ id: 'a', headline: 'a' }),
      organizations: { name: 'A', slug: 'a' },
    };
    const item = toNewsItemWithOrg(row);
    expect(item.organization).toEqual({ name: 'A', slug: 'a', city_normalized: null });
    expect('organizations' in item).toBe(false);
  });

  it('visibleOrganization keeps active rows only, as the public policy does (SPEC 7.3, 12)', () => {
    const active = makeOrganization({ ein: '123456789', slug: 'a', name: 'A' });
    expect(visibleOrganization(active)).toBe(active);
    expect(visibleOrganization({ ...active, irs_status: 'revoked' })).toBeNull();
    expect(visibleOrganization({ ...active, irs_status: 'revoked', verified: true })).toBeNull();
    expect(
      visibleOrganization({ ...active, irs_status: 'unknown', founding_partner: true }),
    ).toBeNull();
    expect(visibleOrganization(null)).toBeNull();
  });

  it('visibleOrganization and isPublicOrganization leave out a row an admin hid or merged', () => {
    const active = makeOrganization({ ein: '123456789', slug: 'a', name: 'A' });
    expect(isPublicOrganization(active)).toBe(true);
    expect(isPublicOrganization({ ...active, admin_hidden: true })).toBe(false);
    expect(visibleOrganization({ ...active, admin_hidden: true, verified: true })).toBeNull();
    expect(
      visibleOrganization({
        ...active,
        admin_hidden: true,
        merged_into: '22222222-2222-4222-8222-222222222222',
      }),
    ).toBeNull();
  });

  it('toOrgCandidate reads verified from the row unless the caller passes it', () => {
    const org = makeOrganization({ ein: '123456789', slug: 'a', name: 'A', verified: true });
    expect(toOrgCandidate(org, false).verified).toBe(true);
    expect(toOrgCandidate({ ...org, verified: false }, false).verified).toBe(false);
    expect(toOrgCandidate(org, false, false).verified).toBe(false);
    // A match_candidates row carries no verified column.
    const candidateRow = { ...org, verified: undefined };
    expect(toOrgCandidate(candidateRow, true).verified).toBe(false);
    expect(toOrgCandidate(candidateRow, true, true).verified).toBe(true);
  });

  it('toOrgCandidate reads can_act only as a true value, and a missing one counts as false', () => {
    const org = makeOrganization({ ein: '123456789', slug: 'a', name: 'A' });
    expect(toOrgCandidate({ ...org, can_act: true }, false).can_act).toBe(true);
    expect(toOrgCandidate({ ...org, can_act: false }, false).can_act).toBe(false);
    expect(toOrgCandidate({ ...org, can_act: null }, false).can_act).toBe(false);
    expect(toOrgCandidate(org, false).can_act).toBe(false);
    // Only the flag counts: the results page passes organizations rows, which have links and no flag.
    const linked = { ...org, website: 'https://example.org', donate_url: 'https://example.org/g' };
    expect(toOrgCandidate(linked, false).can_act).toBe(false);
  });

  it('canActOn is true when a website or a Donate link holds any text', () => {
    expect(canActOn({ website: 'https://example.org', donate_url: null })).toBe(true);
    expect(canActOn({ website: null, donate_url: 'https://example.org/give' })).toBe(true);
    expect(canActOn({ website: ' example.org ', donate_url: '' })).toBe(true);
    expect(canActOn({ website: null, donate_url: null })).toBe(false);
    expect(canActOn({ website: '   ', donate_url: '\t\n' })).toBe(false);
    expect(canActOn({ website: '  ', donate_url: '　﻿' })).toBe(false);
  });

  it('toMatchResultOrganization keeps the card columns and what Why this matched needs', () => {
    const org = makeOrganization({
      ein: '123456789',
      slug: 'a',
      name: 'A',
      cause_areas: ['youth'],
      countywide: true,
      cities_served: ['Ojai'],
      match_vector: { 'cause.youth': 1 },
    });
    expect(toMatchResultOrganization(org)).toEqual({
      id: org.id,
      slug: 'a',
      name: 'A',
      city_normalized: 'Ventura',
      revenue_band: null,
      cause_areas: ['youth'],
      mission: null,
      verified: false,
      featured: false,
      updated_at: '2026-10-01T00:00:00Z',
      match_vector: { 'cause.youth': 1 },
      countywide: true,
      cities_served: ['Ojai'],
      founding_partner: false,
      donor_match_eligible: true,
      irs_status: 'active',
      revenue_source: 'irs_bmf',
    });
  });
});

describe('id lists and policy statuses', () => {
  it('uniqueUuids keeps canonical ids once, in order, up to the limit', () => {
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    expect(uniqueUuids([a, 'nope', a.toUpperCase(), b, null], 10)).toEqual([a, b]);
    expect(uniqueUuids([a, b], 1)).toEqual([a]);
    expect(uniqueUuids([], 10)).toEqual([]);
  });

  it('orderByIds returns rows in the order asked and skips ids with no row', () => {
    const rows = [{ id: 'b' }, { id: 'a' }, { id: 'c' }];
    expect(orderByIds(rows, ['c', 'x', 'a', 'B'])).toEqual([{ id: 'c' }, { id: 'a' }, { id: 'b' }]);
  });

  it('policyStatuses adds draft only on request', () => {
    expect(policyStatuses(undefined)).toEqual(['published', 'adopted']);
    expect(policyStatuses(false)).toEqual(['published', 'adopted']);
    expect(policyStatuses(true)).toEqual(['draft', 'published', 'adopted']);
  });

  it('isPublicSettingKey mirrors settings_get', () => {
    expect(isPublicSettingKey('match.results_count')).toBe(true);
    expect(isPublicSettingKey('stats.as_of')).toBe(true);
    expect(isPublicSettingKey('featured.cap_per_cause')).toBe(true);
    expect(isPublicSettingKey('stripe.secret')).toBe(false);
  });
});
