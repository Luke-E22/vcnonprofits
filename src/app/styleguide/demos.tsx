'use client';

// The styleguide's interactive samples. Only the pieces that need state live here.

import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { Button, QuizOption, SearchField, Tag } from '@/components/ui';
import {
  CheckboxField,
  Fieldset,
  FileField,
  SelectField,
  SubmitButton,
  TextArea,
  TextField,
} from '@/components/form';

const CHIP_LABELS = ['Arts and culture', 'Education', 'Youth', 'Environment', 'Health', 'Seniors'];

// Draws each chip's invisible touch target (its ::before) as a dashed outline, for the styleguide only.
const SHOW_TARGETS =
  '[&_button]:before:outline-1 [&_button]:before:outline-dashed [&_button]:before:outline-line-strong';

export interface TagChipsDemoProps {
  /** Names the list of chips. */
  label: string;
  /** Outline each chip's 44px touch target. */
  showTargets?: boolean;
}

/** A row of filter chips on the shared vcn-chips list, the way the Directory filters use them. */
export function TagChipsDemo({ label, showTargets = false }: TagChipsDemoProps) {
  const [pressed, setPressed] = useState<ReadonlySet<string>>(() => new Set(['Arts and culture']));

  function toggle(chip: string) {
    setPressed((current) => {
      const next = new Set(current);
      if (next.has(chip)) next.delete(chip);
      else next.add(chip);
      return next;
    });
  }

  return (
    <ul aria-label={label} className={showTargets ? `vcn-chips ${SHOW_TARGETS}` : 'vcn-chips'}>
      {CHIP_LABELS.map((chip) => {
        const on = pressed.has(chip);
        return (
          <li key={chip}>
            <Tag tone={on ? 'pacific' : 'neutral'} pressed={on} onClick={() => toggle(chip)}>
              {chip}
            </Tag>
          </li>
        );
      })}
    </ul>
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

const CITIES = [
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
].map((city) => ({ value: city.toLowerCase().replace(/\s+/g, '-'), label: city }));

/**
 * Every form field in its preview state. The action saves nothing; it waits a moment so the
 * SubmitButton shows its pending label.
 */
export function FormDemo() {
  async function wait() {
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return (
    <form action={wait} className="vcn-form" aria-label="Sample profile form">
      <TextField
        id="sg-org-name"
        label="Organization name"
        hint="As it appears on your IRS determination letter."
        autoComplete="organization"
        required
      />
      <TextField
        id="sg-website"
        label="Website"
        type="url"
        inputMode="url"
        defaultValue="www"
        error="Enter the full address, starting with https://"
      />
      <SelectField
        id="sg-city"
        label="City"
        placeholder="Choose a city"
        hint="Where your main office is."
        options={CITIES}
      />
      <TextArea id="sg-mission" label="Mission" hint="One or two sentences in your own words." />
      <TextField id="sg-publish-at" label="Publish at" type="datetime-local" hint="Pacific time." />
      <Fieldset legend="Cities served" hint="Check every city your programs reach.">
        <CheckboxField id="sg-serve-ojai" name="cities" value="ojai" label="Ojai" defaultChecked />
        <CheckboxField id="sg-serve-ventura" name="cities" value="ventura" label="Ventura" />
        <CheckboxField
          id="sg-countywide"
          name="countywide"
          label="We serve the whole county"
          hint="Check this if your programs reach all ten cities."
        />
      </Fieldset>
      <Fieldset
        id="sg-causes"
        legend="Cause areas"
        hint="Choose up to five."
        error="Choose at least one cause area."
      >
        <CheckboxField id="sg-cause-arts" name="causes" value="arts" label="Arts and culture" />
        <CheckboxField id="sg-cause-youth" name="causes" value="youth" label="Youth" />
      </Fieldset>
      <FileField
        id="sg-logo"
        label="Logo"
        hint="PNG or JPG. A square image looks best on the card."
        accept="image/png,image/jpeg"
      />
      <div className="vcn-form-actions">
        <SubmitButton pendingLabel="Saving">Save profile</SubmitButton>
        <Button variant="quiet" type="reset">
          Clear
        </Button>
      </div>
    </form>
  );
}
