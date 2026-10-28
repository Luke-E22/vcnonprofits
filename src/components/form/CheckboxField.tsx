import type { InputHTMLAttributes, ReactNode } from 'react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

/** A 44px row with a native checkbox in pacific and a visible body label. */
export interface CheckboxFieldProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'name' | 'type'
> {
  id: string;
  /** Defaults to the id. */
  name?: string;
  label: ReactNode;
  hint?: string;
  error?: string | null;
}

export function CheckboxField({
  id,
  name = id,
  label,
  hint,
  error,
  className,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: CheckboxFieldProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('vcn-form-field', className)}>
      <div className="vcn-form-check">
        <input
          {...rest}
          id={id}
          name={name}
          type="checkbox"
          aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
          aria-invalid={error ? true : undefined}
        />
        <label htmlFor={id}>{label}</label>
      </div>
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
