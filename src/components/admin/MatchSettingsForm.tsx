'use client';

import { useActionState } from 'react';
import { SubmitButton, TextField } from '@/components/form';
import { IDLE_STATE, textDefault, type AdminAction } from '@/lib/admin/action-state';
import { SETTING_RANGES, type AdminSettingsValues } from '@/lib/admin/settings';
import { ActionMessage } from './AdminActionForm';

const R = SETTING_RANGES;

/** The four match.* settings and the Featured cap per cause area (SPEC 4, 8.1). */
export function MatchSettingsForm({
  action,
  settings,
}: {
  action: AdminAction;
  settings: AdminSettingsValues;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  const values = state.values;
  const errors = state.fieldErrors;
  return (
    <form action={formAction} className="vcn-form" aria-label="Donor Match settings">
      <TextField
        id="results_count"
        label="Results shown"
        type="number"
        inputMode="numeric"
        min={R.results_count.min}
        max={R.results_count.max}
        step={1}
        hint={`match.results_count. A whole number from ${R.results_count.min} to ${R.results_count.max}.`}
        defaultValue={textDefault(values, 'results_count', String(settings.results_count))}
        error={errors.results_count}
      />
      <TextField
        id="featured_max_slots"
        label="Featured slots"
        type="number"
        inputMode="numeric"
        min={R.featured_max_slots.min}
        max={R.featured_max_slots.max}
        step={1}
        hint="match.featured_max_slots. Fewer than the results shown, so at least one result is organic."
        defaultValue={textDefault(
          values,
          'featured_max_slots',
          String(settings.featured_max_slots),
        )}
        error={errors.featured_max_slots}
      />
      <TextField
        id="featured_min_score"
        label="Featured minimum score"
        type="number"
        inputMode="decimal"
        min={R.featured_min_score.min}
        max={R.featured_min_score.max}
        step={0.01}
        hint={`match.featured_min_score. From ${R.featured_min_score.min} to ${R.featured_min_score.max}: a Featured organization must score at least this to take a slot.`}
        defaultValue={textDefault(
          values,
          'featured_min_score',
          String(settings.featured_min_score),
        )}
        error={errors.featured_min_score}
      />
      <TextField
        id="city_penalty"
        label="City penalty"
        type="number"
        inputMode="decimal"
        min={R.city_penalty.min}
        max={R.city_penalty.max}
        step={0.05}
        hint={`match.city_penalty. From ${R.city_penalty.min} to ${R.city_penalty.max}: the multiplier for an organization outside the donor's city. A multiplier, never an exclusion.`}
        defaultValue={textDefault(values, 'city_penalty', String(settings.city_penalty))}
        error={errors.city_penalty}
      />
      <TextField
        id="cap_per_cause"
        label="Featured cap per cause area"
        type="number"
        inputMode="numeric"
        min={R.cap_per_cause.min}
        max={R.cap_per_cause.max}
        step={1}
        hint={`featured.cap_per_cause. A whole number from ${R.cap_per_cause.min} to ${R.cap_per_cause.max}, or empty for no cap. Whether to cap is still open with Luke.`}
        defaultValue={textDefault(
          values,
          'cap_per_cause',
          settings.cap_per_cause === null ? '' : String(settings.cap_per_cause),
        )}
        error={errors.cap_per_cause}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton pendingLabel="Saving">Save settings</SubmitButton>
      </div>
    </form>
  );
}
