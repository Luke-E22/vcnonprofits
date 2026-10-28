'use client';

import { useActionState } from 'react';
import { SubmitButton, TextField } from '@/components/form';
import { IDLE_STATE, textDefault, type AdminAction } from '@/lib/admin/action-state';
import { EXTRA_STAT_LIMITS } from '@/lib/admin/extra-stats';
import type { ExtraStat } from '@/lib/data/types';
import { ActionMessage } from './AdminActionForm';

const L = EXTRA_STAT_LIMITS;

export interface ExtraStatFormProps {
  action: AdminAction;
  /** The number being edited, with its place on the list and the list's version. Absent to add one. */
  edit?: { stat: ExtraStat; index: number; version: string };
  /** The button text. An edit adds the label for assistive tech, since every row has one. */
  submitLabel: string;
  'aria-label': string;
}

/**
 * Add or edit one of the extra numbers About shows under Sector numbers (SPEC 5.8): the label, the
 * number as it should read and its source line. A new number's form clears after it is added; an
 * edit keeps what was sent while the action refuses it.
 */
export function ExtraStatForm({
  action,
  edit,
  submitLabel,
  'aria-label': ariaLabel,
}: ExtraStatFormProps) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  // What was sent comes back only with an error, and for an edit only while the list is the one it
  // was sent from: after another change moves this row, the fields show the number now in it.
  const values =
    state.status === 'error' && (!edit || state.values?.version?.[0] === edit.version)
      ? state.values
      : null;
  const errors = values ? state.fieldErrors : {};
  const prefix = edit ? `stat-${edit.index}` : 'stat-new';
  return (
    <form action={formAction} className="vcn-form" aria-label={ariaLabel}>
      {edit ? (
        <>
          <input type="hidden" name="index" value={edit.index} />
          <input type="hidden" name="version" value={edit.version} />
        </>
      ) : null}
      <TextField
        id={`${prefix}-label`}
        name="label"
        label="Label"
        required
        autoComplete="off"
        hint={`What the number counts, in sentence case, and not a label About already shows. Up to ${L.label} characters.`}
        defaultValue={textDefault(values, 'label', edit?.stat.label)}
        error={errors.label}
      />
      <TextField
        id={`${prefix}-value`}
        name="value"
        label="Number"
        required
        autoComplete="off"
        hint={`Type the figure as the source states it, formatted as it should read, such as "$2.1B" or "1,948". Never round it up. Up to ${L.value} characters.`}
        defaultValue={textDefault(values, 'value', edit?.stat.value)}
        error={errors.value}
      />
      <TextField
        id={`${prefix}-source`}
        name="source"
        label="Source"
        required
        autoComplete="off"
        hint={`Shown under the number. Name the dataset and the date of the data: "Source: <dataset>, <Month YYYY>." Up to ${L.source} characters.`}
        defaultValue={textDefault(values, 'source', edit?.stat.source)}
        error={errors.source}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton
          pendingLabel="Saving"
          aria-label={edit ? `${submitLabel} ${edit.stat.label}` : undefined}
        >
          {submitLabel}
        </SubmitButton>
      </div>
    </form>
  );
}
