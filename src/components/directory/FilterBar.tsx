'use client';

import { useRouter } from 'next/navigation';
import { useId, useOptimistic, useTransition } from 'react';
import { Button, Tag } from '@/components/ui';
import { CAUSE_AREAS, type CauseKey } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';
import { sizeFilterOptions } from '@/data/revenue-bands';

import { clearFiltersHref, directoryHref, hasActiveFilters, type DirectoryFilters } from './params';

// Layout only; the Tags keep the design system look. Each chip gets an invisible extension above
// and below so its touch target is 44px tall (BRAND.md Accessibility), and the row gap keeps the
// extensions of two rows from overlapping.
const FILTERS = 'flex flex-col gap-space-5';
const GROUP = 'flex flex-col gap-space-3';
const GROUP_LABEL = 't-label text-ink-muted';
const CHIPS =
  'flex list-none flex-wrap gap-x-space-2 gap-y-space-5 py-space-2 [&_button]:relative [&_button]:before:absolute [&_button]:before:inset-x-0 [&_button]:before:top-[calc((100%-44px)/2)] [&_button]:before:bottom-[calc((100%-44px)/2)]';
const ROW = 'grid gap-space-5 md:grid-cols-[minmax(0,1fr)_auto] md:items-start';

export interface FilterBarProps {
  /** The filters the page was rendered with, parsed from its URL. */
  filters: DirectoryFilters;
}

/**
 * The filter Tags under the Directory search (SPEC 5.4): cause areas (any number), city (one),
 * Verified only, and Size (one). Every choice updates the URL, so the server renders the results
 * and the page can be linked; the page number goes back to 1. The pressed state shows at once
 * while the new results load.
 */
export function FilterBar({ filters }: FilterBarProps) {
  const router = useRouter();
  const [, startTransition] = useTransition();
  const [shown, setShown] = useOptimistic(filters);
  const ids = useId();

  function apply(next: DirectoryFilters) {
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
          <Button variant="quiet" href={clearFiltersHref(shown)}>
            Clear filters
          </Button>
        </div>
      ) : null}
    </div>
  );
}
