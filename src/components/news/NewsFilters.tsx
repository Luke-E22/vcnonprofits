'use client';

// The News feed's FilterBar (SPEC 5.6): category Tags (one at a time), a city select and a
// "Coalition only" toggle. Every choice is a URL, so the server renders the filtered feed and
// any view can be linked. Changing a filter goes back to page 1.

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';
import { SelectField } from '@/components/form';
import { Tag } from '@/components/ui';
import { NEWS_CATEGORIES } from '@/data/cause-areas';
import { CITY_OPTIONS } from '@/data/cities';

import { newsHref, parseNewsCity, type NewsFilters as NewsFilterState } from './filters';

// Layout only; the Tags keep the design system look. Each chip button gets an invisible extension
// above and below so its touch target is 44px tall (BRAND.md Accessibility), as the Directory's
// filters do; the row gap keeps the extensions of two rows of chips from overlapping.
const HIT_AREA =
  '[&_button]:relative [&_button]:before:absolute [&_button]:before:inset-x-0 [&_button]:before:top-[calc((100%-44px)/2)] [&_button]:before:bottom-[calc((100%-44px)/2)]';
const CHIPS = `flex list-none flex-wrap gap-x-space-2 gap-y-space-5 py-space-2 ${HIT_AREA}`;
const GROUP_LABEL = 't-label text-ink-muted';

export interface NewsFiltersProps {
  filters: NewsFilterState;
}

const CITY_SELECT_OPTIONS = [
  { value: '', label: 'All cities' },
  ...CITY_OPTIONS.map((city) => ({ value: city, label: city })),
];

export function NewsFilters({ filters }: NewsFiltersProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  function go(next: NewsFilterState) {
    startTransition(() => {
      router.push(newsHref(next), { scroll: false });
    });
  }

  return (
    <div className="flex flex-col gap-space-5" aria-busy={pending || undefined}>
      <div role="group" aria-labelledby="news-filter-category">
        <p id="news-filter-category" className={GROUP_LABEL}>
          Category
        </p>
        <ul className={CHIPS}>
          {NEWS_CATEGORIES.map((category) => {
            const pressed = filters.category === category;
            return (
              <li key={category}>
                <Tag
                  tone={pressed ? 'pacific' : 'neutral'}
                  pressed={pressed}
                  onClick={() => go({ ...filters, category: pressed ? null : category })}
                >
                  {category}
                </Tag>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="flex flex-wrap items-end gap-space-5">
        <div className="w-full sm:w-auto sm:min-w-64">
          <SelectField
            id="news-filter-city"
            label="City"
            value={filters.city ?? ''}
            options={CITY_SELECT_OPTIONS}
            onChange={(event) => go({ ...filters, city: parseNewsCity(event.target.value) })}
          />
        </div>
        <div role="group" aria-labelledby="news-filter-source">
          <p id="news-filter-source" className={GROUP_LABEL}>
            Source
          </p>
          <div className={`py-space-2 ${HIT_AREA}`}>
            <Tag
              tone={filters.coalitionOnly ? 'pacific' : 'neutral'}
              pressed={filters.coalitionOnly}
              onClick={() => go({ ...filters, coalitionOnly: !filters.coalitionOnly })}
            >
              Coalition only
            </Tag>
          </div>
        </div>
      </div>
    </div>
  );
}
