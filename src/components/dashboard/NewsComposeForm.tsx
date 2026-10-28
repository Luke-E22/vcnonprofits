'use client';

import { useState } from 'react';

import {
  EXCERPT_PREVIEW_EMPTY,
  EXCERPT_PREVIEW_LABEL,
  excerptPreview,
} from '@/app/dashboard/_lib/news';
import { BODY_MAX, HEADLINE_MAX, type PublishChoice } from '@/app/dashboard/_lib/schemas';
import { textValue } from '@/app/dashboard/_lib/state';
import { FormMessage, SelectField, SubmitButton, TextArea, TextField } from '@/components/form';

import { FieldError, FieldHint, describedBy } from '../form/shared';
import { useDashboardAction, type DashboardAction } from './useDashboardAction';

export interface NewsComposeFormProps {
  action: DashboardAction;
  categories: readonly string[];
  /** The organization's first cause area, preselected. */
  defaultCategory: string | null;
  /** The earliest "Schedule for" value, a datetime-local string in the county's time zone. */
  minScheduleAt: string;
  /**
   * When set, posting is closed: the compose button is disabled and this sentence says why. The
   * quota message from SPEC 5.11 goes here word for word.
   */
  disabledMessage: string | null;
}

export const WHEN_OPTIONS: ReadonlyArray<{ value: PublishChoice; label: string }> = [
  { value: 'now', label: 'Publish now' },
  { value: 'schedule', label: 'Schedule for a later time' },
  { value: 'draft', label: 'Save as a draft' },
];

const SUBMIT_LABELS: Record<PublishChoice, string> = {
  now: 'Post story',
  schedule: 'Schedule story',
  draft: 'Save draft',
};

/** The News tab's compose form, with the excerpt preview under the body (SPEC 5.11, 9). */
export function NewsComposeForm({
  action,
  categories,
  defaultCategory,
  minScheduleAt,
  disabledMessage,
}: NewsComposeFormProps) {
  // The body and the "When" choice live in state: the excerpt preview and the schedule field
  // follow them as you type, and they survive the form reset after a refused submit.
  const [body, setBody] = useState('');
  const [when, setWhen] = useState<PublishChoice>('now');
  const [state, formAction] = useDashboardAction(async (previous, formData) => {
    const next = await action(previous, formData);
    if (next.status === 'success') {
      setBody('');
      setWhen('now');
    }
    return next;
  });
  const echoed = state.values;
  const errors = state.fieldErrors;
  const excerpt = excerptPreview(body);
  const closed = disabledMessage !== null;

  return (
    <form action={formAction} className="vcn-form" aria-label="Post a story">
      <TextField
        id="headline"
        label="Headline"
        required
        maxLength={HEADLINE_MAX}
        defaultValue={textValue(echoed, 'headline')}
        error={errors.headline}
        disabled={closed}
      />
      <TextArea
        id="body"
        label="Story"
        hint="Markdown works: a blank line starts a new paragraph, **bold** and [links](https://example.org) work, and so do lists."
        required
        rows={12}
        maxLength={BODY_MAX}
        value={body}
        onChange={(event) => setBody(event.currentTarget.value)}
        error={errors.body}
        disabled={closed}
      />
      <div className="flex flex-col gap-space-2 rounded-md border border-line bg-surface-sunken p-space-4">
        <p className="t-label text-ink-muted">{EXCERPT_PREVIEW_LABEL}</p>
        <p className="t-body text-ink" data-testid="excerpt-preview">
          {excerpt || <span className="text-ink-muted">{EXCERPT_PREVIEW_EMPTY}</span>}
        </p>
        <p className="t-caption text-ink-muted">
          The excerpt is generated and cannot be edited, so it always matches the story.
        </p>
      </div>
      <SelectField
        id="category"
        label="Category"
        options={categories.map((category) => ({ value: category, label: category }))}
        placeholder="Choose a category"
        defaultValue={textValue(echoed, 'category', defaultCategory ?? '')}
        required
        error={errors.category}
        disabled={closed}
      />
      <fieldset className="vcn-form-fieldset" disabled={closed}>
        <legend className="t-label">When</legend>
        <div className="vcn-form-fieldset-body">
          {WHEN_OPTIONS.map((option) => (
            <div key={option.value} className="vcn-form-check">
              {/* Uncontrolled, with the default following the choice, so the reset React runs
                  after each submit lands on the current choice rather than the first one. */}
              <input
                id={`when-${option.value}`}
                type="radio"
                name="when"
                value={option.value}
                defaultChecked={when === option.value}
                onChange={() => setWhen(option.value)}
              />
              <label htmlFor={`when-${option.value}`}>{option.label}</label>
            </div>
          ))}
        </div>
      </fieldset>
      {when === 'schedule' ? (
        <div className="vcn-form-field">
          <label className="vcn-form-label" htmlFor="schedule_at">
            Schedule for
          </label>
          <input
            id="schedule_at"
            name="schedule_at"
            type="datetime-local"
            min={minScheduleAt}
            required
            defaultValue={textValue(echoed, 'schedule_at')}
            className="vcn-form-input"
            aria-describedby={describedBy(
              'schedule_at-hint',
              errors.schedule_at && 'schedule_at-error',
            )}
            aria-invalid={errors.schedule_at ? true : undefined}
            disabled={closed}
          />
          <FieldHint id="schedule_at-hint">
            Pacific time. The story stays off News until then.
          </FieldHint>
          {errors.schedule_at ? (
            <FieldError id="schedule_at-error">{errors.schedule_at}</FieldError>
          ) : null}
        </div>
      ) : null}
      <FormMessage
        error={state.status === 'error' ? state.message : null}
        success={state.status === 'success' ? state.message : null}
      />
      <div className="vcn-form-actions">
        <SubmitButton
          pendingLabel="Saving"
          disabled={closed}
          aria-describedby={closed ? 'compose-closed' : undefined}
        >
          {SUBMIT_LABELS[when]}
        </SubmitButton>
        {closed ? (
          <p id="compose-closed" className="t-body-sm text-ink">
            {disabledMessage}
          </p>
        ) : null}
      </div>
    </form>
  );
}
