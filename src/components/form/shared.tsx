// Pieces the form fields share. FieldHint, FieldError and describedBy are also exported from
// "@/components/form" for a custom control that needs the same hint and error lines.

import type { ReactNode } from 'react';
import { CircleAlert } from 'lucide-react';

/** Joins the ids a control is described by, or returns undefined when there are none. */
export function describedBy(
  ...parts: Array<string | false | null | undefined>
): string | undefined {
  const ids = parts.filter((part): part is string => Boolean(part));
  return ids.length ? ids.join(' ') : undefined;
}

export function FieldHint({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="vcn-form-hint">
      {children}
    </p>
  );
}

/** The error line under a field: alert text with the alert icon, so color is never the only signal. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="vcn-form-error">
      <CircleAlert size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      <span>{children}</span>
    </p>
  );
}
