'use client';

import { useRouter, useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { SearchField } from '@/components/ui';

import { DIRECTORY_PATH, SEARCH_DEBOUNCE_MS, queryFromInput } from './params';

export interface SearchFormProps {
  /** The page the search updates. Defaults to the Directory. */
  basePath?: string;
}

/** The URL's parameters a search keeps: every filter, but not the old query or the page. */
function keptParams(searchParams: URLSearchParams): [string, string][] {
  return [...searchParams.entries()].filter(([key]) => key !== 'q' && key !== 'page');
}

/**
 * The query string for a search: q first, as directoryHref writes it and as the form submits it
 * without JavaScript, then the filters in the order the URL had them.
 */
function searchQuery(term: string, searchParams: URLSearchParams): string {
  const params = new URLSearchParams(term ? [['q', term]] : []);
  for (const [key, value] of keptParams(searchParams)) params.append(key, value);
  return params.toString();
}

/**
 * The Directory search box (SPEC 5.4). The field keeps its own value; 250ms after the last
 * keystroke it replaces ?q= in the URL, keeping every filter and dropping the page, so the server
 * renders the results. A one-character query is not a search, and an empty box lists everything.
 * Enter searches at once.
 *
 * The form is also a plain GET form to the same page, with the active filters in hidden inputs, so
 * Enter searches before the page hydrates and without JavaScript. Once it has hydrated, the submit
 * handler takes over and replaces the URL in place.
 */
export function SearchForm({ basePath = DIRECTORY_PATH }: SearchFormProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const urlQuery = searchParams.get('q') ?? '';

  const [value, setValue] = useState(urlQuery);
  // The URL query this field last saw, and the query it last asked the router for.
  const [seenQuery, setSeenQuery] = useState(urlQuery);
  const [requested, setRequested] = useState<string | null>(null);

  // The URL's query changed. When this field asked for it, the person's typing stays as it is;
  // when Back, Forward or a link changed it, the field shows the query the results are for.
  if (urlQuery !== seenQuery) {
    setSeenQuery(urlQuery);
    if (urlQuery === requested) setRequested(null);
    else setValue(urlQuery);
  }

  const search = useCallback(
    (term: string) => {
      const query = searchQuery(term, searchParams);
      setRequested(term);
      router.replace(query ? `${basePath}?${query}` : basePath, { scroll: false });
    },
    [basePath, router, searchParams],
  );

  useEffect(() => {
    const term = queryFromInput(value);
    if (term === null || term === urlQuery) return;
    const timer = window.setTimeout(() => search(term), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [value, urlQuery, search]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const term = queryFromInput(value);
    if (term === null || term === urlQuery) return;
    search(term);
  }

  return (
    <form role="search" action={basePath} method="get" onSubmit={onSubmit} className="w-full">
      <SearchField
        id="directory-search"
        name="q"
        label="Find a nonprofit"
        hint='Try "food", "Ojai" or an EIN.'
        placeholder="Search nonprofits"
        autoComplete="off"
        value={value}
        onChange={(event) => setValue(event.target.value)}
      />
      {keptParams(searchParams).map(([key, param], index) => (
        <input key={`${key}-${index}`} type="hidden" name={key} value={param} />
      ))}
    </form>
  );
}
