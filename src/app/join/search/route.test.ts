// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const findMock = vi.hoisted(() => vi.fn());
vi.mock('server-only', () => ({}));
vi.mock('@/lib/data', () => ({ data: { findOrganizationsByNameOrEin: findMock } }));

import { JOIN_SEARCH_LIMIT, JOIN_SEARCH_MAX_LENGTH, joinSearchTerm } from '../_lib/search';
import { GET } from './route';

const PICK = {
  id: '11111111-1111-4111-8111-111111111111',
  slug: 'food-bank-oxnard',
  name: 'Food Bank',
  ein: '123456789',
  city_normalized: 'Oxnard',
  verified: false,
  claimed: false,
};

function get(query: string) {
  return GET(new Request(`http://localhost:3300/join/search${query}`));
}

beforeEach(() => {
  findMock.mockReset();
  findMock.mockResolvedValue([PICK]);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('GET /join/search', () => {
  it('answers no items, without a lookup, under two characters', async () => {
    for (const query of ['', '?q=', '?q=f', '?q=%20f%20']) {
      const response = await get(query);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ items: [] });
    }
    expect(findMock).not.toHaveBeenCalled();
  });

  it('answers { items } with the OrgPick rows for a name or an EIN', async () => {
    const response = await get('?q=%20food%20');
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await response.json();
    expect(body).toEqual({ items: [PICK] });
    expect(Object.keys(body.items[0]).sort()).toEqual(
      ['city_normalized', 'claimed', 'ein', 'id', 'name', 'slug', 'verified'].sort(),
    );
    expect(findMock).toHaveBeenCalledWith('food', JOIN_SEARCH_LIMIT);

    await get('?q=12-3456789');
    expect(findMock).toHaveBeenLastCalledWith('12-3456789', JOIN_SEARCH_LIMIT);
  });

  it('cuts a long term before it reaches the data layer', async () => {
    await get(`?q=${'a'.repeat(500)}`);
    expect(findMock.mock.calls[0]?.[0]).toHaveLength(JOIN_SEARCH_MAX_LENGTH);
  });

  it('answers 500 with no items when the lookup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    findMock.mockRejectedValue(new Error('database down'));
    const response = await get('?q=food');
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      items: [],
      error: 'Search is not available right now.',
    });
  });
});

describe('joinSearchTerm', () => {
  it('trims and enforces the minimum length', () => {
    expect(joinSearchTerm(null)).toBeNull();
    expect(joinSearchTerm(' a ')).toBeNull();
    expect(joinSearchTerm(' ab ')).toBe('ab');
  });
});
