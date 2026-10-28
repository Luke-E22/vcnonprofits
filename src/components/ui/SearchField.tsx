'use client';

import type { ChangeEventHandler } from 'react';
import { Search } from 'lucide-react';

/** The directory search box. Consumer owns the value. */
export interface SearchFieldProps {
  id?: string;
  label?: string;
  placeholder?: string;
  hint?: string;
  value?: string;
  defaultValue?: string;
  onChange?: ChangeEventHandler<HTMLInputElement>;
}

export function SearchField({
  id = 'vcn-search',
  label,
  placeholder = 'Search nonprofits',
  hint,
  value,
  defaultValue,
  onChange,
}: SearchFieldProps) {
  const hintId = `${id}-hint`;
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
          placeholder={placeholder}
          value={value}
          defaultValue={defaultValue}
          onChange={onChange}
          aria-describedby={hint ? hintId : undefined}
        />
      </div>
      {hint ? (
        <div className="vcn-field-hint" id={hintId}>
          {hint}
        </div>
      ) : null}
    </div>
  );
}
