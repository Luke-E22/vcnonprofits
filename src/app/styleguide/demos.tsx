'use client';

// The styleguide's interactive samples. Only the pieces that need state live here.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { QuizOption, SearchField, Tag } from '@/components/ui';

export function TagChipsDemo() {
  const [arts, setArts] = useState(true);
  const [environment, setEnvironment] = useState(false);
  return (
    <>
      <Tag onClick={() => setArts((v) => !v)} pressed={arts} tone={arts ? 'pacific' : 'neutral'}>
        Arts & culture
      </Tag>
      <Tag
        onClick={() => setEnvironment((v) => !v)}
        pressed={environment}
        tone={environment ? 'pacific' : 'neutral'}
      >
        Environment
      </Tag>
    </>
  );
}

export function SearchFieldDemo() {
  const [value, setValue] = useState('');
  return (
    <SearchField
      id="styleguide-search"
      label="Find a nonprofit"
      placeholder="Name, cause or city"
      hint='Try "food", "Ojai" or an EIN.'
      value={value}
      onChange={(event) => setValue(event.target.value)}
    />
  );
}

const QUIZ_OPTIONS = [
  {
    value: 'kids',
    label: 'Kids and families',
    description: 'Youth programs, early childhood, family stability',
  },
  { value: 'land', label: 'Land, water and coast', description: 'Conservation, trails, climate' },
  {
    value: 'basics',
    label: 'Food, housing and health',
    description: 'Food banks, shelters, clinics',
  },
  { value: 'arts', label: 'Arts and culture', description: 'Music, theater, museums, libraries' },
];

const ARROW_STEPS: Record<string, number> = {
  ArrowDown: 1,
  ArrowRight: 1,
  ArrowUp: -1,
  ArrowLeft: -1,
};

function radiosIn(group: HTMLElement | null): HTMLElement[] {
  return Array.from(group?.querySelectorAll<HTMLElement>('[role="radio"]') ?? []);
}

/**
 * A radio group the way the quiz builds one (SPEC 10, QuizOption README): the group carries the
 * question as its label, only the selected option sits in the tab order, the arrow keys move
 * selection and focus together and wrap at the ends, and space selects the focused option.
 */
export function QuizOptionDemo() {
  const [selected, setSelected] = useState('kids');
  const groupRef = useRef<HTMLDivElement>(null);

  // Roving tabindex: one tab stop for the whole group, on the selected option.
  useEffect(() => {
    for (const radio of radiosIn(groupRef.current)) {
      radio.tabIndex = radio.getAttribute('aria-checked') === 'true' ? 0 : -1;
    }
  }, [selected]);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = ARROW_STEPS[event.key];
    if (step === undefined) return;
    event.preventDefault();
    const radios = radiosIn(groupRef.current);
    const focused = radios.indexOf(document.activeElement as HTMLElement);
    const from = focused === -1 ? QUIZ_OPTIONS.findIndex((o) => o.value === selected) : focused;
    const next = (from + step + QUIZ_OPTIONS.length) % QUIZ_OPTIONS.length;
    const option = QUIZ_OPTIONS[next];
    if (!option) return;
    setSelected(option.value);
    radios[next]?.focus();
  }

  return (
    <div
      ref={groupRef}
      className="vcn-col"
      role="radiogroup"
      aria-label="What matters most to you?"
      onKeyDown={onKeyDown}
    >
      {QUIZ_OPTIONS.map((option) => (
        <QuizOption
          key={option.value}
          label={option.label}
          description={option.description}
          selected={selected === option.value}
          onSelect={() => setSelected(option.value)}
          name="q1"
          value={option.value}
        />
      ))}
    </div>
  );
}
