/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
  useSearchParams: () => new URLSearchParams(),
}));

import { FilterBar } from './FilterBar';
import {
  EMPTY_FILTERS,
  clearFiltersHref,
  directoryHref,
  hasActiveFilters,
  parseDirectoryParams,
  type DirectoryFilters,
} from './params';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

beforeEach(() => {
  navigation.replace.mockReset();
  navigation.push.mockReset();
});

function filters(patch: Partial<DirectoryFilters>): DirectoryFilters {
  return { ...EMPTY_FILTERS, ...patch };
}

describe('FilterBar', () => {
  it('shows every cause area as a chip with its pressed state', () => {
    render(<FilterBar filters={filters({ causes: ['education'] })} />);
    const causes = screen.getByRole('group', { name: 'Cause area' });
    const chips = within(causes).getAllByRole('button');
    expect(chips).toHaveLength(10);
    expect(within(causes).getByRole('button', { name: 'Education' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(causes).getByRole('button', { name: 'Education' })).toHaveClass(
      'vcn-tag-pacific',
    );
    expect(within(causes).getByRole('button', { name: 'Youth' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });

  it('adds a cause to the URL, keeps the search and the other filters, and resets the page', async () => {
    render(<FilterBar filters={filters({ q: 'food', causes: ['education'], page: 4 })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Youth' }));
    expect(navigation.push).toHaveBeenCalledWith('/directory?q=food&cause=education&cause=youth', {
      scroll: false,
    });
  });

  it('removes a pressed cause', async () => {
    render(<FilterBar filters={filters({ causes: ['education', 'youth'] })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Education' }));
    expect(navigation.push).toHaveBeenCalledWith('/directory?cause=youth', { scroll: false });
  });

  it('offers the eleven city choices as Tags, one at a time', async () => {
    const { unmount } = render(<FilterBar filters={filters({ city: 'Ojai' })} />);
    const city = screen.getByRole('group', { name: 'City' });
    const chips = within(city).getAllByRole('button');
    expect(chips.map((chip) => chip.textContent)).toEqual([
      'Camarillo',
      'Fillmore',
      'Moorpark',
      'Ojai',
      'Oxnard',
      'Port Hueneme',
      'Santa Paula',
      'Simi Valley',
      'Thousand Oaks',
      'Ventura',
      'Unincorporated Ventura County',
    ]);
    expect(within(city).getByRole('button', { name: 'Ojai' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(within(city).getByRole('button', { name: 'Ventura' })).toHaveAttribute(
      'aria-pressed',
      'false',
    );
    expect(screen.queryByRole('combobox')).toBeNull();
    await userEvent.click(
      within(city).getByRole('button', { name: 'Unincorporated Ventura County' }),
    );
    expect(navigation.push).toHaveBeenLastCalledWith(
      '/directory?city=Unincorporated+Ventura+County',
      { scroll: false },
    );
    unmount();

    render(<FilterBar filters={filters({ city: 'Ojai', causes: ['youth'] })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Ojai' }));
    expect(navigation.push).toHaveBeenLastCalledWith('/directory?cause=youth', { scroll: false });
  });

  it('chooses one size at a time and clears it when pressed again', async () => {
    const { unmount } = render(<FilterBar filters={filters({ size: 'small' })} />);
    const size = screen.getByRole('group', { name: 'Size' });
    expect(within(size).getByRole('button', { name: 'Small organization' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await userEvent.click(within(size).getByRole('button', { name: '$1M to $5M' }));
    expect(navigation.push).toHaveBeenLastCalledWith('/directory?size=1m-5m', { scroll: false });
    unmount();

    render(<FilterBar filters={filters({ size: 'small' })} />);
    await userEvent.click(screen.getByRole('button', { name: 'Small organization' }));
    expect(navigation.push).toHaveBeenLastCalledWith('/directory', { scroll: false });
  });

  it('toggles Verified only', async () => {
    render(<FilterBar filters={filters({ q: 'arts' })} />);
    const verified = screen.getByRole('button', { name: 'Verified only' });
    expect(verified).toHaveAttribute('aria-pressed', 'false');
    await userEvent.click(verified);
    expect(navigation.push).toHaveBeenCalledWith('/directory?q=arts&verified=1', {
      scroll: false,
    });
  });

  it('shows a Clear filters link only when a filter is set, keeping the search', () => {
    const { unmount } = render(<FilterBar filters={filters({ q: 'food' })} />);
    expect(screen.queryByRole('link', { name: 'Clear filters' })).toBeNull();
    unmount();

    render(
      <FilterBar
        filters={filters({ q: 'food', city: 'Ojai', verified: true, causes: ['health'], page: 2 })}
      />,
    );
    const clear = screen.getByRole('link', { name: 'Clear filters' });
    expect(clear).toHaveAttribute('href', '/directory?q=food');
    expect(clear).toHaveClass('vcn-btn-quiet');
  });
});

describe('Directory URL params', () => {
  it('parses known values and drops anything else', () => {
    expect(
      parseDirectoryParams({
        q: '  food bank ',
        cause: ['youth', 'not-a-cause', 'education', 'youth'],
        city: 'Ojai',
        verified: '1',
        size: 'small',
        page: '3',
      }),
    ).toEqual({
      q: 'food bank',
      causes: ['education', 'youth'],
      city: 'Ojai',
      verified: true,
      size: 'small',
      page: 3,
    });
    expect(
      parseDirectoryParams({
        q: 'f',
        city: 'Los Angeles',
        size: 'huge',
        page: '-2',
        verified: 'no',
      }),
    ).toEqual(EMPTY_FILTERS);
    expect(parseDirectoryParams({ page: 'abc' }).page).toBe(1);
  });

  it('builds one URL per filter set and leaves page 1 out', () => {
    expect(directoryHref({})).toBe('/directory');
    expect(directoryHref({ page: 1, q: '' })).toBe('/directory');
    expect(
      directoryHref({
        page: 2,
        size: 'over-10m',
        verified: true,
        city: 'Port Hueneme',
        causes: ['youth', 'arts_culture'],
        q: '77-0406042',
      }),
    ).toBe(
      '/directory?q=77-0406042&cause=arts_culture&cause=youth&city=Port+Hueneme&verified=1&size=over-10m&page=2',
    );
    const set = filters({ q: 'ojai', causes: ['animals'], page: 5 });
    expect(hasActiveFilters(set)).toBe(true);
    expect(hasActiveFilters(filters({ q: 'ojai' }))).toBe(false);
    expect(clearFiltersHref(set)).toBe('/directory?q=ojai');
  });
});
