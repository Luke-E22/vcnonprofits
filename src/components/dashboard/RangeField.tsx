'use client';

import { useState } from 'react';

import { FieldError, describedBy } from '@/components/form';
import { cx } from '../ui/shared';

/**
 * A labeled 0 to 100 slider for "What you do", with the current value in text beside the label.
 * Uncontrolled, so React's form reset after a save restores the value the action echoes back.
 */
export interface RangeFieldProps {
  id: string;
  name: string;
  label: string;
  defaultValue: number;
  error?: string | null;
  className?: string;
}

export function rangeValueText(value: number): string {
  return `${value} of 100`;
}

export function RangeField({ id, name, label, defaultValue, error, className }: RangeFieldProps) {
  const [value, setValue] = useState(defaultValue);
  const [seenDefault, setSeenDefault] = useState(defaultValue);
  // A new default (after a save or a failed save) is what the input shows once the form resets.
  if (seenDefault !== defaultValue) {
    setSeenDefault(defaultValue);
    setValue(defaultValue);
  }
  const valueId = `${id}-value`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('vcn-form-field', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-space-3">
        <label className="t-body text-ink" htmlFor={id}>
          {label}
        </label>
        <span id={valueId} className="t-body-sm tabular-nums text-ink-muted">
          {rangeValueText(value)}
        </span>
      </div>
      <input
        id={id}
        name={name}
        type="range"
        min={0}
        max={100}
        step={1}
        defaultValue={defaultValue}
        onChange={(event) => setValue(Number(event.currentTarget.value))}
        aria-valuetext={rangeValueText(value)}
        aria-describedby={describedBy(error && errorId)}
        aria-invalid={error ? true : undefined}
        className="min-h-11 w-full cursor-pointer accent-pacific"
      />
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
