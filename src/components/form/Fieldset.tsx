import { useId, type ReactNode } from 'react';
import { cx } from '../ui/shared';
import { FieldError, FieldHint, describedBy } from './shared';

/**
 * A group of related fields: no border, the legend in the label style, an optional hint and an
 * optional error under it. The fieldset is described by both, so a screen reader hears the error
 * when focus enters the group.
 */
export interface FieldsetProps {
  legend: string;
  hint?: string;
  /** An error about the group as a whole, such as too many boxes checked. */
  error?: string | null;
  children: ReactNode;
  /** Also the base of the hint and error ids (`${id}-hint`, `${id}-error`). */
  id?: string;
  className?: string;
}

export function Fieldset({ legend, hint, error, children, id, className }: FieldsetProps) {
  const generated = useId();
  const base = id ?? generated;
  const hintId = `${base}-hint`;
  const errorId = `${base}-error`;
  return (
    <fieldset
      id={id}
      className={cx('vcn-form-fieldset', className)}
      aria-describedby={describedBy(hint && hintId, error && errorId)}
    >
      <legend className="t-label">{legend}</legend>
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      {error ? <FieldError id={errorId}>{error}</FieldError> : null}
      <div className="vcn-form-fieldset-body">{children}</div>
    </fieldset>
  );
}
