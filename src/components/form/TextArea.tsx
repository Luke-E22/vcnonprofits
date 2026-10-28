import type { TextareaHTMLAttributes } from 'react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

/** A labeled multi-line input with room for about five lines. */
export interface TextAreaProps extends Omit<
  TextareaHTMLAttributes<HTMLTextAreaElement>,
  'id' | 'name'
> {
  id: string;
  /** Defaults to the id. */
  name?: string;
  label: string;
  hint?: string;
  error?: string | null;
}

export function TextArea({
  id,
  name = id,
  label,
  hint,
  error,
  className,
  'aria-describedby': ariaDescribedBy,
  ...rest
}: TextAreaProps) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <div className={cx('vcn-form-field', className)}>
      <label className="vcn-form-label" htmlFor={id}>
        {label}
      </label>
      <textarea
        {...rest}
        id={id}
        name={name}
        className="vcn-form-input vcn-form-textarea"
        aria-describedby={describedBy(ariaDescribedBy, hint && hintId, error && errorId)}
        aria-invalid={error ? true : undefined}
      />
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
    </div>
  );
}
