// The result every dashboard server action returns to its form, and small helpers to build it.
// This lives outside the actions.ts files because a 'use server' module may export only async
// functions. Pure: safe in client components.

/** One message per field, keyed by the field's name attribute. */
export type FieldErrors = Partial<Record<string, string>>;

/** The text values a form sent, keyed by name. Repeated names (checkbox groups) become arrays. */
export type FormValues = Record<string, string | string[]>;

export interface ActionState {
  status: 'idle' | 'success' | 'error';
  /** The sentence the FormMessage shows. */
  message: string | null;
  fieldErrors: FieldErrors;
  /**
   * What the person submitted, echoed back so a form keeps their input after React resets it at
   * the end of an action. Absent when the form should clear, as after a story is posted.
   */
  values?: FormValues;
}

export const IDLE_STATE: ActionState = { status: 'idle', message: null, fieldErrors: {} };

/** What "Test fetch" found, without importing anything. */
export interface FeedPreview {
  title: string;
  /** The first three item titles. */
  items: string[];
  /** How many items the feed holds in all. */
  total: number;
}

export interface TestFetchState extends ActionState {
  preview?: FeedPreview;
}

export interface FeaturedState extends ActionState {
  /** Set when the per-cause cap is reached: the cause area labels that are full. */
  capFull?: string[];
}

export const CHECK_FIELDS_MESSAGE = 'Check the fields marked above.';

export function actionError(
  message: string,
  fieldErrors: FieldErrors = {},
  values?: FormValues,
): ActionState {
  return { status: 'error', message, fieldErrors, ...(values ? { values } : {}) };
}

export function actionSuccess(message: string, values?: FormValues): ActionState {
  return { status: 'success', message, fieldErrors: {}, ...(values ? { values } : {}) };
}

/** The shape of a zod issue that fieldErrorsFrom reads. */
export interface IssueLike {
  path: ReadonlyArray<PropertyKey>;
  message: string;
}

/**
 * The first message for each field. A path into the "What you do" sliders keeps its key
 * ("vector.cause.youth"); anything else is reported on its top-level field, so an invalid entry
 * in a checkbox group lands on the group.
 */
export function fieldErrorsFrom(issues: ReadonlyArray<IssueLike>): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of issues) {
    const [head, next] = issue.path;
    if (head === undefined) continue;
    const key = head === 'vector' && next !== undefined ? `vector.${String(next)}` : String(head);
    if (!errors[key]) errors[key] = issue.message;
  }
  return errors;
}

/**
 * The text entries of a FormData as FormValues. Files and React's internal $ACTION entries are
 * skipped. Names listed in `multi` always come back as arrays, even with one or no entry.
 */
export function formValues(formData: FormData, multi: readonly string[] = []): FormValues {
  const values: FormValues = {};
  for (const name of multi) values[name] = [];
  for (const [name, value] of formData.entries()) {
    if (typeof value !== 'string' || name.startsWith('$ACTION')) continue;
    if (multi.includes(name)) {
      (values[name] as string[]).push(value);
    } else {
      values[name] = value;
    }
  }
  return values;
}

/** One text value from FormValues, or the fallback. */
export function textValue(values: FormValues | undefined, name: string, fallback = ''): string {
  const value = values?.[name];
  return typeof value === 'string' ? value : fallback;
}

/** A list value from FormValues, or the fallback. */
export function listValue(
  values: FormValues | undefined,
  name: string,
  fallback: readonly string[] = [],
): readonly string[] {
  const value = values?.[name];
  return Array.isArray(value) ? value : fallback;
}
