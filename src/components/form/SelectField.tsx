import type { SelectHTMLAttributes } from 'react';
import { ChevronDown } from 'lucide-react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

/** A labeled native select. The placeholder is a disabled first option, selected until a choice is made. */
export interface SelectFieldProps extends Omit<
  SelectHTMLAttributes<HTMLSelectElement>,
  'id' | 'name' | 'children' | 'placeholder'
> {
  id: string;
  /** Defaults to the id. */
  name?: string;
  label: string;
  hint?: string;
  error?: string | null;
  options: ReadonlyArray<SelectOption>;
  placeholder?: string;
}

export function SelectField({
  id,
  name = id,
  label,
  hint,
  error,
  options,
  placeholder,
  className,
  value,
  defaultValue,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: SelectFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  // An uncontrolled select with a placeholder starts on the placeholder, which fails `required`.
  const initial =
    value === undefined ? (defaultValue ?? (placeholder ? '' : undefined)) : undefined;
  return (
    <div className={cx('vcn-form-field', className)}>
      <label className="vcn-form-label" htmlFor={id}>
        {label}
      </label>
      <div className="vcn-form-select-wrap">
        <select
          {...rest}
          id={id}
          name={name}
          className="vcn-form-input vcn-form-select"
          value={value}
          defaultValue={initial}
          aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
          aria-invalid={error ? true : undefined}
        >
          {placeholder ? (
            <option value="" disabled>
              {placeholder}
            </option>
          ) : null}
          {options.map((option) => (
            <option key={option.value} value={option.value} disabled={option.disabled}>
              {option.label}
            </option>
          ))}
        </select>
        <ChevronDown size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      </div>
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
