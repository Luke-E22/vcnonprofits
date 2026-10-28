import type { InputHTMLAttributes } from 'react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

/** A labeled single-line input. The label is always visible; a placeholder never replaces it. */
export interface TextFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'name' | 'type'
> {
  id: string;
  /** Defaults to the id. */
  name?: string;
  label: string;
  hint?: string;
  error?: string | null;
  type?:
    'text' | 'email' | 'url' | 'tel' | 'password' | 'number' | 'search' | 'date' | 'datetime-local';
}

export function TextField({
  id,
  name = id,
  label,
  hint,
  error,
  type = 'text',
  className,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: TextFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('vcn-form-field', className)}>
      <label className="vcn-form-label" htmlFor={id}>
        {label}
      </label>
      <input
        {...rest}
        id={id}
        name={name}
        type={type}
        className="vcn-form-input"
        aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
        aria-invalid={error ? true : undefined}
      />
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
