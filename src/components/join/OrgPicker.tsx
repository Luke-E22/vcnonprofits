'use client';

// Pick the organization a membership is for (SPEC 5.7): search by name or EIN through
// GET /join/search, then choose one result. The results are a radio group built from QuizOption,
// the way the quiz builds one: one tab stop, arrow keys move selection and focus. The choice is
// submitted with the surrounding form through a hidden input.
//
// An error from the last submit is linked to the search box (aria-describedby, aria-invalid) and
// to the list, and focus moves to the search box each time the form reports one, so a screen
// reader hears it even when no organization is listed.

import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';

import { FieldError } from '@/components/form/shared';
import { QuizOption, SearchField } from '@/components/ui';
import { formatEin } from '@/lib/data/format';
import type { OrgPick } from '@/lib/data/types';

/** Matches the Directory search: at least two characters, 250ms after the last keystroke. */
export const ORG_SEARCH_MIN_LENGTH = 2;
export const ORG_SEARCH_DEBOUNCE_MS = 250;

export interface OrgPickerProps {
  /** The hidden input's name. */
  name?: string;
  /** Preselected, such as the signed-in person's own organization. */
  initial?: OrgPick | null;
  /** An error from the last submit, shown under the list. */
  error?: string | null;
  /**
   * Changes on every submit that reports an error (the action's state object), so focus returns
   * to the search box even when the same error comes back twice.
   */
  errorSignal?: unknown;
  /** The search route; GET ?q= answers { items: OrgPick[] }. */
  searchUrl?: string;
  debounceMs?: number;
  idPrefix?: string;
}

type SearchStatus = 'idle' | 'short' | 'loading' | 'done' | 'error';

type SearchResult = { term: string; status: 'loading' | 'done' | 'error'; items: OrgPick[] };

const ARROW_STEPS: Record<string, number> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

/** "Oxnard · EIN 12-3456789", plus a note when the profile already has an owner. */
export function orgPickDescription(org: OrgPick): string {
  const parts = [org.city_normalized ?? 'City not listed', `EIN ${formatEin(org.ein)}`];
  if (org.claimed) parts.push('Profile already claimed');
  return parts.join(' · ');
}

function isOrgPick(value: unknown): value is OrgPick {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return typeof row.id === 'string' && typeof row.name === 'string' && typeof row.ein === 'string';
}

function statusText(status: SearchStatus, count: number): string {
  switch (status) {
    case 'short':
      return 'Type at least two characters.';
    case 'loading':
      return 'Searching.';
    case 'error':
      return 'Search is not working right now. Try again in a moment.';
    case 'done':
      return count === 0
        ? 'No organizations match. Try a shorter name or the nine-digit EIN.'
        : 'Choose your organization from the list.';
    default:
      return '';
  }
}

export function OrgPicker({
  name = 'orgId',
  initial = null,
  error = null,
  errorSignal,
  searchUrl = '/join/search',
  debounceMs = ORG_SEARCH_DEBOUNCE_MS,
  idPrefix,
}: OrgPickerProps) {
  const generated = useId();
  const prefix = idPrefix ?? `org-picker${generated.replace(/:/g, '')}`;
  const searchId = `${prefix}-search`;
  // SearchField names its hint `${id}-hint`.
  const searchHintId = `${searchId}-hint`;
  const groupLabelId = `${prefix}-label`;
  const errorId = `${prefix}-error`;

  const [query, setQuery] = useState('');
  const [found, setFound] = useState<SearchResult | null>(null);
  const [selected, setSelected] = useState<OrgPick | null>(initial);
  const groupRef = useRef<HTMLDivElement>(null);

  const term = query.trim();
  const searchable = term.length >= ORG_SEARCH_MIN_LENGTH;

  useEffect(() => {
    if (!searchable) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setFound({ term, status: 'loading', items: [] });
      try {
        const response = await fetch(`${searchUrl}?q=${encodeURIComponent(term)}`, {
          signal: controller.signal,
          headers: { accept: 'application/json' },
        });
        if (!response.ok) throw new Error(`Search answered ${response.status}`);
        const body = (await response.json()) as { items?: unknown };
        const items = Array.isArray(body.items) ? body.items.filter(isOrgPick) : [];
        setFound({ term, status: 'done', items });
      } catch {
        if (controller.signal.aborted) return;
        setFound({ term, status: 'error', items: [] });
      }
    }, debounceMs);
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [term, searchable, searchUrl, debounceMs]);

  // Results belong to the term they were fetched for; anything older is not shown.
  const current = searchable && found?.term === term ? found : null;
  const results = current?.status === 'done' ? current.items : [];
  const status: SearchStatus =
    term.length === 0 ? 'idle' : !searchable ? 'short' : (current?.status ?? 'loading');

  // The chosen organization stays in the list while the person searches again.
  const options =
    selected && !results.some((org) => org.id === selected.id) ? [selected, ...results] : results;
  const selectedIndex = selected ? options.findIndex((org) => org.id === selected.id) : -1;

  // SearchField takes no aria props, so the error is linked to its input here. React set the hint
  // id once and never rewrites the attribute, so this stays until the error changes.
  useEffect(() => {
    const input = document.getElementById(searchId);
    if (!input) return;
    input.setAttribute('aria-describedby', error ? `${searchHintId} ${errorId}` : searchHintId);
    if (error) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
  }, [error, searchId, searchHintId, errorId]);

  // Only a submit changes these, so typing with the error still shown does not move focus.
  useEffect(() => {
    if (error && errorSignal !== undefined) document.getElementById(searchId)?.focus();
  }, [error, errorSignal, searchId]);

  function radios(): HTMLElement[] {
    return Array.from(groupRef.current?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
  }

  // Roving tabindex: one tab stop for the group, on the chosen option or else the first.
  useEffect(() => {
    radios().forEach((radio, index) => {
      radio.tabIndex = index === (selectedIndex === -1 ? 0 : selectedIndex) ? 0 : -1;
    });
  });

  function onGroupKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = ARROW_STEPS[event.key];
    if (step === undefined || options.length === 0) return;
    event.preventDefault();
    const list = radios();
    const focused = list.indexOf(document.activeElement as HTMLElement);
    const from = focused === -1 ? Math.max(selectedIndex, 0) : focused;
    const next = (from + step + options.length) % options.length;
    const option = options[next];
    if (!option) return;
    setSelected(option);
    list[next]?.focus();
  }

  // Enter in the search box would submit the surrounding form; it searches instead.
  function onSearchKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Enter' && (event.target as HTMLElement).id === searchId) {
      event.preventDefault();
    }
  }

  const message = statusText(status, results.length);

  return (
    <div className="flex w-full flex-col gap-space-4">
      <div onKeyDown={onSearchKeyDown}>
        <SearchField
          id={searchId}
          label="Find your organization"
          placeholder="Name or EIN"
          hint="Search by name or by the nine-digit EIN, then choose your organization."
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      </div>
      <p className="t-body-sm text-ink-muted" aria-live="polite">
        {message}
      </p>
      <div className="flex flex-col gap-space-3">
        <p id={groupLabelId} className="t-label text-ink-muted">
          Your organization
        </p>
        {options.length > 0 ? (
          <div
            ref={groupRef}
            role="radiogroup"
            aria-labelledby={groupLabelId}
            aria-describedby={error ? errorId : undefined}
            aria-invalid={error ? true : undefined}
            className="flex flex-col gap-space-3"
            onKeyDown={onGroupKeyDown}
          >
            {options.map((org) => (
              <QuizOption
                key={org.id}
                label={org.name}
                description={orgPickDescription(org)}
                selected={selected?.id === org.id}
                onSelect={() => setSelected(org)}
                value={org.id}
              />
            ))}
          </div>
        ) : (
          <p className="t-body text-ink-muted">
            None chosen yet. Search above to find your organization.
          </p>
        )}
        {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      </div>
      <input type="hidden" name={name} value={selected?.id ?? ''} />
    </div>
  );
}
