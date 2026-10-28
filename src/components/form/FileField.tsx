import type { InputHTMLAttributes } from 'react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

/** A labeled native file input in the same box as the other fields. */
export interface FileFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'name' | 'type' | 'value'
> {
  id: string;
  /** Defaults to the id. */
  name?: string;
  label: string;
  hint?: string;
  error?: string | null;
  accept?: string;
}

export function FileField({
  id,
  name = id,
  label,
  hint,
  error,
  accept,
  className,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: FileFieldProps) {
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
        type="file"
        accept={accept}
        className="vcn-form-input vcn-form-file"
        aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
        aria-invalid={error ? true : undefined}
      />
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
