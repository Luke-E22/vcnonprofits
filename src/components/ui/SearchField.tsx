'use client';

import type { ChangeEventHandler, InputHTMLAttributes } from 'react';
import { Search } from 'lucide-react';
import { FieldError, describedBy } from '../form/shared';

/**
 * The directory search box. Consumer owns the value.
 *
 * The first seven props are the kit's (design/components/index.d.ts, which stays as the kit ships
 * it). This port adds the rest: name, autoComplete, required and form, so the box can submit with
 * a form; error, an alert line under the field like the form kit's FieldError, with the alert
 * border and aria-invalid on the input; and aria-describedby, kept ahead of the hint and error ids.
 */
export interface SearchFieldProps {
  id?: string;
  label?: string;
  placeholder?: string;
  hint?: string;
  value?: string;
  defaultValue?: string;
  onChange?: ChangeEventHandler<HTMLInputElement>;
  /** The form field name the typed value submits under. */
  name?: string;
  autoComplete?: InputHTMLAttributes<HTMLInputElement>['autoComplete'];
  required?: boolean;
  /** The id of a form elsewhere on the page that this box belongs to. */
  form?: string;
  /** Shown under the field in alert text with the alert icon; sets aria-invalid on the input. */
  error?: string | null;
  /** Ids of anything else that describes the box. They come before the hint and the error. */
  'aria-describedby'?: string;
}

export function SearchField({
  id = 'vcn-search',
  label,
  placeholder = 'Search nonprofits',
  hint,
  value,
  defaultValue,
  onChange,
  name,
  autoComplete,
  required,
  form,
  error,
  'aria-describedby': ariaDescribedBy,
}: SearchFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className="vcn-field">
      {label ? (
        <label className="vcn-field-label" htmlFor={id}>
          {label}
        </label>
      ) : null}
      <div className="vcn-field-wrap">
        <Search size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        <input
          id={id}
          className="vcn-field-input"
          type="search"
          name={name}
          placeholder={placeholder}
          value={value}
          defaultValue={defaultValue}
          onChange={onChange}
          autoComplete={autoComplete}
          required={required}
          form={form}
          aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
          aria-invalid={error ? true : undefined}
        />
      </div>
      {hint ? (
        <div className="vcn-field-hint" id={hintId}>
          {hint}
        </div>
      ) : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
