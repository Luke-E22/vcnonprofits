import { useId, type ReactNode } from 'react';
import { cx } from '../ui/shared';
import { FieldHint } from './shared';

/** A group of related fields: no border, the legend in the label style, an optional hint under it. */
export interface FieldsetProps {
  legend: string;
  hint?: string;
  children: ReactNode;
  id?: string;
  className?: string;
}

export function Fieldset({ legend, hint, children, id, className }: FieldsetProps) {
  const generated = useId();
  const hintId = `${id ?? generated}-hint`;
  return (
    <fieldset
      id={id}
      className={cx('vcn-form-fieldset', className)}
      aria-describedby={hint ? hintId : undefined}
    >
      <legend className="t-label">{legend}</legend>
      {hint ? <FieldHint id={hintId}>{hint}</FieldHint> : null}
      <div className="vcn-form-fieldset-body">{children}</div>
    </fieldset>
  );
}
