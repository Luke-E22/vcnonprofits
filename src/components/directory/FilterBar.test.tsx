/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
  useSearchParams: () => new URLSearchParams(),
}));

import { FilterBar, filtersSummary } from './FilterBar';
import {
  EMPTY_FILTERS,
  activeFilterCount,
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

/** Close the details as a tap on its summary does: the browser fires toggle in a later task. */
async function closePanel(details: HTMLDetailsElement) {
  await act(async () => {
    details.open = false;
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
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

  it('folds the filters into a details element labeled Filters, closed with no filter set', () => {
    const { container } = render(<FilterBar filters={filters({ q: 'food' })} />);
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details).not.toBeNull();
    expect(details.open).toBe(false);
    const summary = details.querySelector('summary');
    expect(summary).toHaveTextContent(/^Filters$/);
    expect(summary).toHaveClass('vcn-btn', 'md:supports-[selector(::details-content)]:hidden');
    expect(details).toHaveClass('md:details-content:[content-visibility:visible]');
    expect(within(details).getByRole('group', { name: 'Cause area' })).toBeInTheDocument();
  });

  it('opens the details with the number of filters set in its label', () => {
    const { container } = render(
      <FilterBar
        filters={filters({ causes: ['education', 'youth'], city: 'Ojai', verified: true })}
      />,
    );
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    expect(details.querySelector('summary')).toHaveTextContent(/^Filters \(4\)$/);
  });

  it('keeps the details as the person left it while its own chips change the filters', async () => {
    const { container, rerender } = render(<FilterBar filters={filters({ city: 'Ojai' })} />);
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    // The person closes it, clears the city with its chip and then chooses a size.
    await closePanel(details);
    await userEvent.click(screen.getByRole('button', { name: 'Ojai' }));
    rerender(<FilterBar filters={filters({})} />);
    expect(details.open).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Small organization' }));
    rerender(<FilterBar filters={filters({ size: 'small' })} />);
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')).toHaveTextContent(/^Filters \(1\)$/);
    // A new search keeps it too.
    rerender(<FilterBar filters={filters({ q: 'food', size: 'small' })} />);
    expect(details.open).toBe(false);
  });

  it('stays open when its chips or Clear filters clear the last filter', async () => {
    const { container, rerender } = render(<FilterBar filters={filters({ city: 'Ojai' })} />);
    const details = container.querySelector('details') as HTMLDetailsElement;
    await userEvent.click(screen.getByRole('button', { name: 'Ojai' }));
    rerender(<FilterBar filters={filters({})} />);
    expect(details.open).toBe(true);
    expect(details.querySelector('summary')).toHaveTextContent(/^Filters$/);

    rerender(<FilterBar filters={filters({ q: 'food', causes: ['youth'] })} />);
    const clear = screen.getByRole('link', { name: 'Clear filters' });
    // Stop the anchor itself; the test only needs the panel to see the click.
    clear.addEventListener('click', (event) => event.preventDefault());
    await userEvent.click(clear);
    rerender(<FilterBar filters={filters({ q: 'food' })} />);
    expect(details.open).toBe(true);
  });

  it('applies the open rule again when a link or Back changes the filters', async () => {
    // Next keeps the component mounted from one Directory URL to the next.
    const { container, rerender } = render(
      <FilterBar filters={filters({ q: 'zzqqxx', city: 'Ojai' })} />,
    );
    const details = container.querySelector('details') as HTMLDetailsElement;
    expect(details.open).toBe(true);
    // Clear the search and filters, or the header's Directory link.
    rerender(<FilterBar filters={filters({})} />);
    expect(details.open).toBe(false);
    expect(details.querySelector('summary')).toHaveTextContent(/^Filters$/);
    // Back to a page with a filter set.
    rerender(<FilterBar filters={filters({ q: 'zzqqxx', city: 'Ojai' })} />);
    expect(details.open).toBe(true);
    // A link to another filter set after the person closed the panel.
    await closePanel(details);
    rerender(<FilterBar filters={filters({ causes: ['health'] })} />);
    expect(details.open).toBe(true);
  });

  it('scrolls a sideways row to a pressed chip it hides, and leaves a row alone when one shows', () => {
    // jsdom has no layout, so give the rows and chips a phone's boxes: each row is 375px wide and
    // scrolls; Unincorporated Ventura County sits past its right edge, Youth inside the screen.
    const box = (left: number, right: number) => ({ left, right }) as DOMRect;
    const rect = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (
      this: Element,
    ) {
      if (this.tagName === 'UL') return box(0, 375);
      if (this.textContent === 'Unincorporated Ventura County') return box(1171, 1462);
      if (this.textContent === 'Youth') return box(250, 320);
      return box(0, 60);
    });
    const scrollWidth = vi
      .spyOn(Element.prototype, 'scrollWidth', 'get')
      .mockImplementation(function (this: Element) {
        return this.tagName === 'UL' ? 1500 : 0;
      });
    const clientWidth = vi
      .spyOn(Element.prototype, 'clientWidth', 'get')
      .mockImplementation(function (this: Element) {
        return this.tagName === 'UL' ? 375 : 0;
      });
    try {
      render(
        <FilterBar
          filters={filters({ causes: ['youth'], city: 'Unincorporated Ventura County' })}
        />,
      );
      const row = (name: string) =>
        screen.getByRole('group', { name }).querySelector('ul') as HTMLUListElement;
      // The least scroll that brings the chip's right edge to the row's.
      expect(row('City').scrollLeft).toBe(1462 - 375);
      expect(row('Cause area').scrollLeft).toBe(0);
      expect(row('Size').scrollLeft).toBe(0);
    } finally {
      rect.mockRestore();
      scrollWidth.mockRestore();
      clientWidth.mockRestore();
    }
  });

  it('gives every chip list the shared vcn-chips layout', () => {
    const { container } = render(<FilterBar filters={filters({})} />);
    const lists = container.querySelectorAll('ul');
    expect(lists).toHaveLength(4);
    for (const list of lists) expect(list).toHaveClass('vcn-chips');
    expect(container.querySelector('[class*="before:"]')).toBeNull();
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

  it('counts each cause area and the city, Verified only and size filters', () => {
    expect(activeFilterCount(filters({ q: 'food', page: 3 }))).toBe(0);
    expect(
      activeFilterCount(
        filters({ causes: ['youth', 'health'], city: 'Ventura', verified: true, size: 'small' }),
      ),
    ).toBe(5);
    expect(filtersSummary(0)).toBe('Filters');
    expect(filtersSummary(2)).toBe('Filters (2)');
  });
});
