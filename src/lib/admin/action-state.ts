// What every admin server action returns to its form (SPEC 5.12). Plain data, safe to import from
// client components: the forms read it through useActionState and show the message in text.

import type { ZodError } from 'zod';

export interface AdminActionState {
  status: 'idle' | 'ok' | 'error';
  /** One sentence for the FormMessage above or below the form. */
  message: string | null;
  /** Extra lines under the message, such as the counts of an IRS refresh. */
  details: string[];
  /** Field name to error text, shown under the field it belongs to. */
  fieldErrors: Record<string, string>;
  /**
   * The submitted values, sent back when a form should keep what was typed. React resets an
   * uncontrolled form after its action, so the fields read their defaults from here first.
   */
  values: FormValues | null;
}

/** Every submitted field as a list of strings; a checkbox that was not ticked is absent. */
export type FormValues = Record<string, string[]>;

export type AdminAction = (
  state: AdminActionState,
  formData: FormData,
) => Promise<AdminActionState>;

export const IDLE_STATE: AdminActionState = {
  status: 'idle',
  message: null,
  details: [],
  fieldErrors: {},
  values: null,
};

export const NOT_CONFIGURED_TITLE = 'Admin needs a Supabase project. This preview has none.';
export const NO_SERVICE_ROLE_TITLE = 'Admin needs the Supabase service role key.';

export function actionOk(
  message: string,
  details: string[] = [],
  values: FormValues | null = null,
): AdminActionState {
  return { status: 'ok', message, details, fieldErrors: {}, values };
}

export function actionError(
  message: string,
  fieldErrors: Record<string, string> = {},
  details: string[] = [],
  values: FormValues | null = null,
): AdminActionState {
  return { status: 'error', message, details, fieldErrors, values };
}

/** The first issue per top-level field, keyed by the form field name. */
export function fieldErrorsFrom(error: ZodError): Record<string, string> {
  const errors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.length > 0 ? String(issue.path[0]) : '_form';
    if (!(key in errors)) errors[key] = issue.message;
  }
  return errors;
}

/** The state a form gets back when its fields did not validate. */
export function invalidState(error: ZodError, values: FormValues | null = null): AdminActionState {
  return actionError('Check the fields marked below.', fieldErrorsFrom(error), [], values);
}

/** The submitted text fields, for sending back with the state. Files are left out. */
export function formValues(formData: FormData): FormValues {
  const values: FormValues = {};
  for (const [name, value] of formData.entries()) {
    if (typeof value !== 'string' || name.startsWith('$ACTION')) continue;
    (values[name] ??= []).push(value);
  }
  return values;
}

/** A field's default: the value sent back with the state, else the stored one. */
export function textDefault(
  values: FormValues | null,
  name: string,
  stored: string | null | undefined,
): string {
  if (values) return values[name]?.[0] ?? '';
  return stored ?? '';
}

/** A checkbox's default: ticked in the values sent back, else the stored flag. */
export function checkedDefault(
  values: FormValues | null,
  name: string,
  stored: boolean,
  value?: string,
): boolean {
  if (!values) return stored;
  const sent = values[name] ?? [];
  return value === undefined ? sent.length > 0 : sent.includes(value);
}

/** A FormData value as trimmed text; missing and file values become the empty string. */
export function formText(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === 'string' ? value.trim() : '';
}

/** Every value of a repeated field, such as a group of checkboxes, as trimmed text. */
export function formList(formData: FormData, name: string): string[] {
  return formData
    .getAll(name)
    .filter((value): value is string => typeof value === 'string')
    .map((value) => value.trim())
    .filter((value) => value.length > 0);
}

/** A checkbox: present means checked. */
export function formFlag(formData: FormData, name: string): boolean {
  return formData.get(name) !== null;
}

/** The text of an unknown thrown value. */
export function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message: unknown }).message;
    if (typeof message === 'string') return message;
  }
  return String(error);
}
