'use client';

import { ChevronDown, ChevronUp } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useOptimistic, useRef, useState, useTransition } from 'react';
import { Button, Tag } from '@/components/ui';
import { CAUSE_AREAS, type CauseKey } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';
import { sizeFilterOptions } from '@/data/revenue-bands';

import {
  activeFilterCount,
  clearFiltersHref,
  directoryHref,
  directoryQuery,
  hasActiveFilters,
  type DirectoryFilters,
} from './params';

// Layout only; the Tags keep the design system look, and ui.css gives every filter chip its 44px
// target and the vcn-chips row gaps that keep two rows of targets apart.
//
// Below 768px the filters fold into a details element, and each group is one row of chips that
// scrolls sideways to the screen edge, so an open panel is four rows of chips rather than
// seventeen and the results are not far down a phone screen. A scrolling row clips what spills out
// of it, so it keeps space-3 above and below for the chips' 44px targets and their focus rings.
// From 768px the rows wrap, the summary is hidden and the content shows whether the details is open
// or not, through ::details-content. A browser without ::details-content keeps the summary at every
// width, so the filters can always be opened.
const PANEL = 'group/filters';
const SUMMARY =
  'vcn-btn vcn-btn-secondary w-fit list-none [&::-webkit-details-marker]:hidden md:supports-[selector(::details-content)]:hidden';
const SHOW_FROM_MD = 'md:details-content:[content-visibility:visible]';
const FILTERS =
  'mt-space-5 flex flex-col gap-space-5 md:supports-[selector(::details-content)]:mt-0';
const GROUP = 'flex flex-col gap-space-3';
const GROUP_LABEL = 't-label text-ink-muted';
const CHIPS =
  'vcn-chips max-md:-mx-space-6 max-md:flex-nowrap max-md:overflow-x-auto max-md:*:shrink-0 max-md:px-space-6 max-md:py-space-3';
// One column that may shrink below its chips on a phone, so a sideways row never widens the page.
const ROW = 'grid grid-cols-1 gap-space-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start';

export interface FilterBarProps {
  /** The filters the page was rendered with, parsed from its URL. */
  filters: DirectoryFilters;
}

/**
 * Scroll each sideways row that hides all of its pressed chips so the first one shows, as when a
 * phone opens a page with Unincorporated Ventura County chosen. A row that fits, a row with a
 * pressed chip in view (the one the person just tapped, say) and a row that is not laid out
 * because the panel is closed are left alone.
 */
function revealPressedChips(panel: HTMLElement | null) {
  for (const row of panel?.querySelectorAll<HTMLElement>('ul') ?? []) {
    if (row.scrollWidth <= row.clientWidth) continue;
    const pressed = [...row.querySelectorAll<HTMLElement>('[aria-pressed="true"]')];
    if (pressed.length === 0) continue;
    const rowBox = row.getBoundingClientRect();
    const inView = (chip: HTMLElement) => {
      const box = chip.getBoundingClientRect();
      return box.left >= rowBox.left && box.right <= rowBox.right;
    };
    if (pressed.some(inView)) continue;
    // The least scroll that shows the chip inside the row's padding, either way.
    const inset = Number.parseFloat(getComputedStyle(row).paddingLeft) || 0;
    const box = pressed[0].getBoundingClientRect();
    const past = box.right - (rowBox.right - inset);
    row.scrollLeft +=
      past > 0
        ? Math.min(past, box.left - (rowBox.left + inset))
        : box.left - (rowBox.left + inset);
  }
}

/** "Filters", or "Filters (2)" with two filters set. */
export function filtersSummary(count: number): string {
  return count > 0 ? `Filters (${count})` : 'Filters';
}

/** The filters in a URL without the search or the page, in one fixed form. */
function filterKey(filters: DirectoryFilters): string {
  const { causes, city, verified, size } = filters;
  return directoryQuery({ causes, city, verified, size });
}

/**
 * The filter Tags under the Directory search (SPEC 5.4): cause areas (any number), city (one),
 * Verified only, and Size (one). Every choice updates the URL, so the server renders the results
 * and the page can be linked; the page number goes back to 1. The pressed state shows at once
 * while the new results load.
 *
 * On a phone the filters sit in a details element labeled Filters with the number set. It opens on
 * a page that has a filter set and is closed otherwise. Next keeps this component mounted from one
 * Directory URL to the next, so the same rule applies again whenever the filters change by any
 * other way than the panel's own chips and Clear filters link: a link such as Clear the search and
 * filters or the header's Directory, or Back. A change the panel made leaves it as the person left
 * it, and so does a new search.
 */
export function FilterBar({ filters }: FilterBarProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(filters);
  const [open, setOpen] = useState(() => hasActiveFilters(filters));
  const ids = useId();
  const panel = useRef<HTMLDetailsElement>(null);

  // The filters the page last rendered with, and the filter sets the panel has asked for that
  // have not arrived yet, oldest first.
  const key = filterKey(filters);
  const [renderedKey, setRenderedKey] = useState(key);
  const [requested, setRequested] = useState<readonly string[]>([]);
  if (key !== renderedKey) {
    const asked = requested.indexOf(key);
    setRenderedKey(key);
    setRequested(asked === -1 ? [] : requested.slice(asked + 1));
    if (asked === -1) setOpen(hasActiveFilters(filters));
  }

  function request(next: DirectoryFilters) {
    const nextKey = filterKey(next);
    setRequested((list) => [...list, nextKey]);
  }

  // When the filters change and when the panel opens.
  useEffect(() => {
    if (open) revealPressedChips(panel.current);
  }, [filters, open]);

  function apply(next: DirectoryFilters) {
    request(next);
    startTransition(() => {
      setShown(next);
      router.push(directoryHref({ ...next, page: 1 }), { scroll: false });
    });
  }

  function toggleCause(key: CauseKey) {
    const causes = shown.causes.includes(key)
      ? shown.causes.filter((cause) => cause !== key)
      : [...shown.causes, key];
    apply({ ...shown, causes });
  }

  return (
    <details
      ref={panel}
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
      className={`${PANEL} ${SHOW_FROM_MD}`}
    >
      <summary className={SUMMARY}>
        {filtersSummary(activeFilterCount(shown))}
        <ChevronDown
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          focusable="false"
          className="group-open/filters:hidden"
        />
        <ChevronUp
          size={16}
          strokeWidth={1.75}
          aria-hidden="true"
          focusable="false"
          className="hidden group-open/filters:block"
        />
      </summary>

      <div className={FILTERS}>
        <div role="group" aria-labelledby={`${ids}-cause`} className={GROUP}>
          <p id={`${ids}-cause`} className={GROUP_LABEL}>
            Cause area
          </p>
          <ul className={CHIPS}>
            {CAUSE_AREAS.map((cause) => {
              const pressed = shown.causes.includes(cause.key);
              return (
                <li key={cause.key}>
                  <Tag
                    tone={pressed ? 'pacific' : 'neutral'}
                    pressed={pressed}
                    onClick={() => toggleCause(cause.key)}
                  >
                    {cause.label}
                  </Tag>
                </li>
              );
            })}
          </ul>
        </div>

        <div role="group" aria-labelledby={`${ids}-city`} className={GROUP}>
          <p id={`${ids}-city`} className={GROUP_LABEL}>
            City
          </p>
          <ul className={CHIPS}>
            {CITY_OPTIONS.map((city) => {
              const pressed = shown.city === city;
              return (
                <li key={city}>
                  <Tag
                    tone={pressed ? 'pacific' : 'neutral'}
                    pressed={pressed}
                    onClick={() => apply({ ...shown, city: pressed ? null : city })}
                  >
                    {city}
                  </Tag>
                </li>
              );
            })}
          </ul>
        </div>

        <div className={ROW}>
          <div role="group" aria-labelledby={`${ids}-size`} className={GROUP}>
            <p id={`${ids}-size`} className={GROUP_LABEL}>
              Size
            </p>
            <ul className={CHIPS}>
              {sizeFilterOptions.map((option) => {
                const pressed = shown.size === option.value;
                return (
                  <li key={option.value}>
                    <Tag
                      tone={pressed ? 'pacific' : 'neutral'}
                      pressed={pressed}
                      onClick={() => apply({ ...shown, size: pressed ? null : option.value })}
                    >
                      {option.label}
                    </Tag>
                  </li>
                );
              })}
            </ul>
          </div>

          <div role="group" aria-labelledby={`${ids}-profile`} className={GROUP}>
            <p id={`${ids}-profile`} className={GROUP_LABEL}>
              Profile
            </p>
            <ul className={CHIPS}>
              <li>
                <Tag
                  tone={shown.verified ? 'pacific' : 'neutral'}
                  pressed={shown.verified}
                  onClick={() => apply({ ...shown, verified: !shown.verified })}
                >
                  Verified only
                </Tag>
              </li>
            </ul>
          </div>
        </div>

        {hasActiveFilters(shown) ? (
          <div>
            <Button
              variant="quiet"
              href={clearFiltersHref(shown)}
              onClick={(event) => {
                // A click that opens a new tab or window leaves this page's filters as they are.
                const modified = event.metaKey || event.ctrlKey || event.shiftKey || event.altKey;
                if (event.button !== 0 || modified) return;
                request({ ...shown, causes: [], city: null, verified: false, size: null });
              }}
            >
              Clear filters
            </Button>
          </div>
        ) : null}
      </div>
    </details>
  );
}
