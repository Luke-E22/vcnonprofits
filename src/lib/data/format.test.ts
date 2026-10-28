import { describe, expect, it } from 'vitest';

import { site } from '@/config/site';

import {
  formatCount,
  formatDateCard,
  formatDateLong,
  formatEin,
  formatMoney,
  formatRevenueBandMeta,
  newsToItemProps,
  orgToCardProps,
} from './format';
import { makeNewsItem } from './test-helpers';
import type { NewsItemWithOrg, OrgCardData } from './types';

describe('formatRevenueBandMeta', () => {
  it('labels a band the way OrgCard shows it and never guesses', () => {
    expect(formatRevenueBandMeta('$1M to $5M')).toBe('Revenue $1M to $5M');
    expect(formatRevenueBandMeta('Over $10M')).toBe('Revenue over $10M');
    expect(formatRevenueBandMeta('Small organization')).toBe('Small organization');
    expect(formatRevenueBandMeta(null)).toBe('Revenue unknown');
    expect(formatRevenueBandMeta(undefined)).toBe('Revenue unknown');
    expect(formatRevenueBandMeta('not a band')).toBe('Revenue unknown');
  });
});

describe('formatDateCard and formatDateLong', () => {
  it('format a timestamp in the county time zone', () => {
    expect(formatDateCard('2026-10-24T12:00:00Z')).toBe('Oct 24, 2026');
    expect(formatDateLong('2026-10-24T12:00:00Z')).toBe('October 24, 2026');
    expect(formatDateCard(new Date('2026-10-24T12:00:00Z'))).toBe('Oct 24, 2026');
  });

  it('shift a late UTC timestamp back to the county date', () => {
    expect(formatDateCard('2026-10-24T05:00:00Z')).toBe('Oct 23, 2026');
    expect(formatDateLong('2026-10-24T05:00:00Z')).toBe('October 23, 2026');
  });

  it('keep a bare calendar date on its day', () => {
    expect(formatDateCard('2026-10-24')).toBe('Oct 24, 2026');
    expect(formatDateLong('2026-10-24')).toBe('October 24, 2026');
    expect(formatDateCard('2026-09-04')).toBe('Sep 4, 2026');
  });

  it('return an empty string for blank or invalid input', () => {
    expect(formatDateCard(null)).toBe('');
    expect(formatDateCard(undefined)).toBe('');
    expect(formatDateCard('')).toBe('');
    expect(formatDateCard('not a date')).toBe('');
    expect(formatDateLong(new Date('nope'))).toBe('');
  });
});

describe('formatMoney, formatCount and formatEin', () => {
  it('write money the way BRAND.md does', () => {
    expect(formatMoney(2_100_000_000)).toBe('$2.1B');
    expect(formatMoney(412_600_000)).toBe('$412.6M');
    expect(formatMoney(49_500)).toBe('$49,500');
    expect(formatMoney(0)).toBe('$0');
  });

  it('separate thousands in counts', () => {
    expect(formatCount(4512)).toBe('4,512');
    expect(formatCount(10)).toBe('10');
    expect(formatCount(1_234_567)).toBe('1,234,567');
  });

  it('print an EIN with its dash', () => {
    expect(formatEin('770406042')).toBe('77-0406042');
    expect(formatEin('39-2204612')).toBe('39-2204612');
  });
});

describe('orgToCardProps', () => {
  const org: OrgCardData = {
    id: '11111111-1111-4111-8111-111111111111',
    slug: 'startup-ventura-ventura',
    name: 'Startup Ventura',
    city_normalized: 'Ventura',
    revenue_band: 'Small organization',
    cause_areas: ['economic_opportunity', 'education', 'community_civic', 'youth'],
    mission: 'Founders stay in the county.',
    verified: true,
    featured: true,
    updated_at: '2026-10-20T16:00:00Z',
  };

  it('maps a search row to OrgCard props with up to three cause labels', () => {
    expect(orgToCardProps(org)).toEqual({
      name: 'Startup Ventura',
      city: 'Ventura',
      revenueBand: 'Small organization',
      causes: ['Economic opportunity', 'Education', 'Community and civic life'],
      mission: 'Founders stay in the county.',
      verified: true,
      featured: true,
      href: '/directory/startup-ventura-ventura',
    });
  });

  it('leaves optional fields undefined when the row has none', () => {
    const props = orgToCardProps({
      ...org,
      city_normalized: null,
      revenue_band: null,
      cause_areas: [],
      mission: null,
      verified: false,
      featured: false,
    });
    expect(props.city).toBeUndefined();
    expect(props.mission).toBeUndefined();
    expect(props.causes).toEqual([]);
    expect(props.revenueBand).toBe('Revenue unknown');
  });
});

describe('newsToItemProps', () => {
  const member: NewsItemWithOrg = {
    ...makeNewsItem({
      id: '22222222-2222-4222-8222-222222222222',
      headline: 'A member story',
      slug: 'a-member-story-2026-10-13',
      excerpt: 'First paragraph.',
      category: 'Education',
      published_at: '2026-10-13T17:00:00Z',
    }),
    organization: {
      name: 'Startup Ventura',
      slug: 'startup-ventura-ventura',
      city_normalized: null,
    },
  };

  it('links a member story to its page under the organization name', () => {
    expect(newsToItemProps(member)).toEqual({
      source: 'Startup Ventura',
      date: 'Oct 13, 2026',
      headline: 'A member story',
      excerpt: 'First paragraph.',
      href: '/news/a-member-story-2026-10-13',
      external: undefined,
      category: 'Education',
      featured: undefined,
    });
  });

  it('names the coalition as the source of a coalition announcement', () => {
    const props = newsToItemProps({
      ...member,
      source: 'coalition',
      featured: true,
      category: 'Coalition',
      organization: null,
    });
    expect(props.source).toBe(site.name);
    expect(props.featured).toBe(true);
    expect(props.href).toBe('/news/a-member-story-2026-10-13');
  });

  it('never credits a member or RSS item to the coalition when its organization is missing', () => {
    expect(newsToItemProps({ ...member, organization: null }).source).toBe('');
    expect(
      newsToItemProps({ ...member, source: 'rss', external: true, organization: null }).source,
    ).toBe('');
  });

  it('names the coalition for a coalition announcement even when an organization is joined', () => {
    expect(newsToItemProps({ ...member, source: 'coalition' }).source).toBe(site.name);
  });

  it('links an RSS item out to its source', () => {
    const props = newsToItemProps({
      ...member,
      source: 'rss',
      external: true,
      url: 'https://example.org/story',
    });
    expect(props.href).toBe('https://example.org/story');
    expect(props.external).toBe(true);
  });

  it('leaves the date and link off when the row has none', () => {
    const props = newsToItemProps({ ...member, published_at: null, slug: null });
    expect(props.date).toBeUndefined();
    expect(props.href).toBeUndefined();
  });
});
