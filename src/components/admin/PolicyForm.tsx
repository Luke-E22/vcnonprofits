'use client';

import { useActionState } from 'react';
import { SelectField, SubmitButton, TextArea, TextField } from '@/components/form';
import { IDLE_STATE, textDefault, type AdminAction } from '@/lib/admin/action-state';
import { POLICY_STATUS_LABELS } from '@/lib/admin/policy';
import { POLICY_STATUSES } from '@/lib/supabase/types';
import { ActionMessage } from './AdminActionForm';

export interface PolicyFormPosition {
  id: string;
  slug: string;
  title: string;
  summary: string | null;
  position_md: string | null;
  evidence_md: string | null;
  ask_md: string | null;
  deadline: string | null;
  status: string;
}

const STATUS_OPTIONS = POLICY_STATUSES.map((status) => ({
  value: status,
  label: POLICY_STATUS_LABELS[status],
}));

/**
 * Create or edit a Policy Agenda position: the three fixed sections in order (SPEC 5.9), an
 * optional deadline and the status.
 */
export function PolicyForm({
  action,
  position,
  submitLabel,
}: {
  action: AdminAction;
  /** Absent for a new position. */
  position?: PolicyFormPosition;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  // A new position's form clears after it saves (the page moves to the edit screen); an edit
  // keeps what was sent.
  const values = position || state.status === 'error' ? state.values : null;
  const errors = state.fieldErrors;
  const prefix = position ? `policy-${position.id}` : 'policy-new';
  const field = (name: string) => `${prefix}-${name}`;
  return (
    <form
      action={formAction}
      className="vcn-form"
      aria-label={position ? `Edit ${position.title}` : 'New position'}
    >
      {position ? <input type="hidden" name="id" value={position.id} /> : null}
      <TextField
        id={field('title')}
        name="title"
        label="Title"
        required
        maxLength={200}
        defaultValue={textDefault(values, 'title', position?.title)}
        error={errors.title}
      />
      <TextField
        id={field('slug')}
        name="slug"
        label="Slug"
        hint="The address: /about/policy/your-slug. Lower-case letters, numbers and hyphens."
        required
        maxLength={120}
        defaultValue={textDefault(values, 'slug', position?.slug)}
        error={errors.slug}
      />
      <TextArea
        id={field('summary')}
        name="summary"
        label="Summary"
        hint="One line for the Policy Agenda cards."
        maxLength={500}
        defaultValue={textDefault(values, 'summary', position?.summary)}
        error={errors.summary}
      />
      <TextArea
        id={field('position_md')}
        name="position_md"
        label="Position"
        hint="Markdown."
        defaultValue={textDefault(values, 'position_md', position?.position_md)}
        error={errors.position_md}
      />
      <TextArea
        id={field('evidence_md')}
        name="evidence_md"
        label="Evidence"
        hint="Markdown. Every figure needs its source."
        defaultValue={textDefault(values, 'evidence_md', position?.evidence_md)}
        error={errors.evidence_md}
      />
      <TextArea
        id={field('ask_md')}
        name="ask_md"
        label="The ask"
        hint="Markdown."
        defaultValue={textDefault(values, 'ask_md', position?.ask_md)}
        error={errors.ask_md}
      />
      <TextField
        id={field('deadline')}
        name="deadline"
        label="Deadline"
        type="date"
        hint="Optional. Shows a gold tag on the position."
        defaultValue={textDefault(values, 'deadline', position?.deadline)}
        error={errors.deadline}
      />
      <SelectField
        id={field('status')}
        name="status"
        label="Status"
        hint="Published and adopted positions are public. Neither is allowed while a section is empty or still marked [PLACEHOLDER or [CONFIRM."
        options={STATUS_OPTIONS}
        defaultValue={textDefault(values, 'status', position?.status ?? 'draft')}
        error={errors.status}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton pendingLabel="Saving">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
