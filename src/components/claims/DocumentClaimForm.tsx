'use client';

import { useActionState } from 'react';

import { claimByDocument } from '@/app/claim/[slug]/actions';
import { FormMessage, Notice, SubmitButton, TextArea, FileField } from '@/components/form';
import { CLAIM_COPY, INITIAL_CLAIM_FORM_STATE, type ClaimFormState } from '@/lib/claims/form-state';
import {
  CLAIM_NOTE_MAX_LENGTH,
  EVIDENCE_ACCEPT,
  EVIDENCE_BUCKET,
  EVIDENCE_ERRORS,
  checkEvidenceFile,
  evidencePath,
} from '@/lib/claims/validate';
import { createClient } from '@/lib/supabase/client';

export interface DocumentClaimFormProps {
  slug: string;
  orgId: string;
  /** The signed-in person's id: the storage policy lets them write only under it. */
  userId: string;
  /** Primary at most once per view: secondary when the email domain button is also shown. */
  primary: boolean;
}

/**
 * Path 2 (SPEC 5.10). The file goes straight from the browser to the private claim-evidence
 * bucket with the person's own session, then the server action checks the stored path and
 * records the claim. A server action body is capped at 1 MB and a Vercel function body at 4.5
 * MB, so a 10 MB letter could not pass through either.
 */
export function DocumentClaimForm({ slug, orgId, userId, primary }: DocumentClaimFormProps) {
  async function submit(previous: ClaimFormState, formData: FormData): Promise<ClaimFormState> {
    const rawNote = formData.get('note');
    const note = typeof rawNote === 'string' ? rawNote : '';
    const chosen = formData.get('evidence');
    const file = chosen instanceof File && chosen.name ? chosen : null;

    const check = checkEvidenceFile(file);
    if (!check.ok) return { status: 'error', message: check.error, note, field: 'evidence' };
    if (!file)
      return { status: 'error', message: EVIDENCE_ERRORS.missing, note, field: 'evidence' };

    const supabase = createClient();
    if (!supabase) return { status: 'error', message: CLAIM_COPY.notSetUp, note };

    const path = evidencePath({ userId, orgId, fileName: file.name });
    try {
      const { error } = await supabase.storage
        .from(EVIDENCE_BUCKET)
        .upload(path, file, { contentType: check.contentType, upsert: false });
      if (error) return { status: 'error', message: CLAIM_COPY.uploadFailed, note };
    } catch {
      return { status: 'error', message: CLAIM_COPY.uploadFailed, note };
    }

    const payload = new FormData();
    payload.set('slug', slug);
    payload.set('evidencePath', path);
    payload.set('note', note);
    return claimByDocument(previous, payload);
  }

  const [state, formAction] = useActionState(submit, INITIAL_CLAIM_FORM_STATE);

  if (state.status === 'pending') {
    return (
      <Notice tone="pacific" title="Your claim is with us.">
        <p>We review every claim by hand and will email you when it is decided.</p>
      </Notice>
    );
  }

  const fileError = state.status === 'error' && state.field === 'evidence' ? state.message : null;
  const formError = state.status === 'error' && state.field !== 'evidence' ? state.message : null;

  return (
    <form action={formAction} className="vcn-form" noValidate>
      <FormMessage error={formError} />
      <input type="hidden" name="slug" value={slug} />
      <FileField
        id="evidence"
        label="IRS determination letter or board resolution"
        hint="PDF, PNG or JPEG, up to 10 MB. Only you and the coalition's reviewers can open it."
        accept={EVIDENCE_ACCEPT}
        required
        error={fileError}
      />
      <TextArea
        id="note"
        label="Anything we should know"
        hint="Optional. For example, your role at the organization."
        maxLength={CLAIM_NOTE_MAX_LENGTH}
        defaultValue={state.status === 'error' ? (state.note ?? '') : ''}
      />
      <div className="vcn-form-actions">
        <SubmitButton variant={primary ? 'primary' : 'secondary'} pendingLabel="Sending">
          Send for review
        </SubmitButton>
      </div>
    </form>
  );
}
