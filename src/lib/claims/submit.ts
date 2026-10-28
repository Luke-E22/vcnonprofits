// The two claim paths of SPEC 5.10 as plain functions with their clients passed in, so the server
// actions in src/app/claim/[slug]/actions.ts stay thin and the tests can use fakes.
//
// Neither trusts the form: the organization is read again by slug, the viewer is read again from
// the verified auth user, and the claim page state is worked out again before anything is written.
//
// Writes, per the RLS policies in supabase/migrations/20261027000300_rls.sql:
// - every claim row goes in pending through the request client, which org_claims_own_insert
//   allows for the person's own pending row (the document path, a dispute, and the email domain
//   path before its approval);
// - the email domain approval goes through the service role, since only it may approve a claim
//   and write organizations.claimed_by, verified and verified_at and profiles.role and org_id, and
//   so does marking a claim a dispute after the fact (claimants have no update policy) or taking
//   back the pending row when an admin hid the profile in the meantime.
//
// A profile an admin hid or merged (admin_hidden) is never claimed: the re-read refuses it, and so
// does the approval.

import 'server-only';

import { z } from 'zod';

import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ServerSupabaseClient } from '@/lib/supabase/server';

import { CLAIM_COPY, type ClaimFormState } from './form-state';
import { notifyClaimPending } from './notify';
import { approveClaimWithClient, type SendDecisionEmail } from './review';
import {
  claimPageState,
  isHiddenFromClaims,
  type ClaimOrganization,
  type ClaimPageState,
  type ClaimViewer,
} from './state';
import {
  DISPUTE_NOTE,
  EVIDENCE_BUCKET,
  claimNote,
  claimNoteSchema,
  isEvidencePathFor,
  splitEvidencePath,
} from './validate';
import { readClaimViewer } from './viewer';

export interface ClaimDeps {
  /** The request client, or null when Supabase is not configured. */
  supabase: ServerSupabaseClient | null;
  /** The service role client, or null when the key is not set. */
  admin: AdminSupabaseClient | null;
  /** Reads an active organization by slug (data.getOrganizationBySlug). */
  getOrganization(slug: string): Promise<ClaimOrganization | null>;
  send?: SendDecisionEmail;
  now?: Date;
}

/**
 * The domain path can also end on a verified profile the person now manages (approved), or find
 * they already manage it (owner). Either way the claim page for slug shows the owner panel, with
 * the membership offer (SPEC 5.10).
 */
export type DomainClaimOutcome =
  ClaimFormState | { status: 'approved'; slug: string } | { status: 'owner'; slug: string };

const slugSchema = z
  .string()
  .trim()
  .min(1)
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const UNIQUE_VIOLATION = '23505';

function errorState(message: string, note?: string | null): ClaimFormState {
  return { status: 'error', message, note: note ?? null };
}

type ClosedState = Exclude<ClaimPageState, { kind: 'open' } | { kind: 'owner' }>;

/** What a state that offers no form means for a form that was just posted. */
function closedState(state: ClosedState, note?: string | null): ClaimFormState {
  switch (state.kind) {
    case 'pending':
      return { status: 'pending', dispute: state.dispute };
    case 'other_org':
      return errorState(CLAIM_COPY.otherOrg, note);
    case 'superseded':
      return errorState(CLAIM_COPY.superseded, note);
    default:
      return errorState(CLAIM_COPY.signedOut, note);
  }
}

type Prepared =
  | { ok: false; done: ClaimFormState }
  | {
      ok: true;
      supabase: ServerSupabaseClient;
      org: ClaimOrganization;
      viewer: Extract<ClaimViewer, { kind: 'signed_in' }>;
      state: ClaimPageState;
    };

/** Reads the organization, the viewer and the page state again, as the page did. */
async function prepare(deps: ClaimDeps, rawSlug: unknown, note?: string | null): Promise<Prepared> {
  const slug = slugSchema.safeParse(rawSlug);
  if (!slug.success) return { ok: false, done: errorState(CLAIM_COPY.notFound, note) };
  if (!deps.supabase) return { ok: false, done: errorState(CLAIM_COPY.notSetUp, note) };
  const org = await deps.getOrganization(slug.data);
  if (!org) return { ok: false, done: errorState(CLAIM_COPY.notFound, note) };
  // The public read already leaves out a hidden or merged profile; this holds whatever read is
  // passed in.
  if (isHiddenFromClaims(org)) return { ok: false, done: errorState(CLAIM_COPY.hidden, note) };
  const viewer = await readClaimViewer(deps.supabase, org.id);
  if (viewer.kind !== 'signed_in') {
    return { ok: false, done: errorState(CLAIM_COPY.signedOut, note) };
  }
  return { ok: true, supabase: deps.supabase, org, viewer, state: claimPageState(org, viewer) };
}

type PendingInsert =
  { outcome: 'inserted'; id: string } | { outcome: 'duplicate' } | { outcome: 'failed' };

/** Inserts the person's own pending claim through the request client. */
async function insertPendingClaim(
  supabase: ServerSupabaseClient,
  row: {
    org_id: string;
    user_id: string;
    method: 'email_domain' | 'document';
    evidence_path?: string | null;
    note: string | null;
  },
): Promise<PendingInsert> {
  const { data, error } = await supabase
    .from('org_claims')
    .insert({ ...row, status: 'pending' })
    .select('id')
    .single();
  if (!error && data) return { outcome: 'inserted', id: data.id };
  if (error?.code === UNIQUE_VIOLATION) return { outcome: 'duplicate' };
  console.warn(`[claims] pending claim insert failed: ${error?.message ?? 'no row'}`);
  return { outcome: 'failed' };
}

/**
 * Path 1, the email domain match. Unclaimed: approved on the spot through the service role (a
 * pending row first, then the same approval an admin gives, with no reviewer). Already claimed by
 * someone else: a pending dispute for an admin. The result says where the form goes next.
 */
export async function submitDomainClaim(
  input: { slug: unknown },
  deps: ClaimDeps,
): Promise<DomainClaimOutcome> {
  const prepared = await prepare(deps, input.slug);
  if (!prepared.ok) return prepared.done;
  const { supabase, org, viewer, state } = prepared;
  if (state.kind === 'owner') return { status: 'owner', slug: org.slug };
  if (state.kind !== 'open') return closedState(state);
  if (!state.domain.available) return errorState(CLAIM_COPY.noDomainMatch);

  const pendingNotice = (dispute: boolean) =>
    notifyClaimPending({
      to: viewer.email,
      name: viewer.fullName,
      orgName: org.name,
      method: 'email_domain',
      dispute,
      send: deps.send,
    });

  if (state.dispute) {
    const inserted = await insertPendingClaim(supabase, {
      org_id: org.id,
      user_id: viewer.userId,
      method: 'email_domain',
      note: DISPUTE_NOTE,
    });
    if (inserted.outcome === 'failed') return errorState(CLAIM_COPY.saveFailed);
    if (inserted.outcome === 'inserted') await pendingNotice(true);
    return { status: 'pending', dispute: true };
  }

  const admin = deps.admin;
  if (!admin) return errorState(CLAIM_COPY.autoApproveUnavailable);

  const inserted = await insertPendingClaim(supabase, {
    org_id: org.id,
    user_id: viewer.userId,
    method: 'email_domain',
    note: null,
  });
  if (inserted.outcome === 'duplicate') return { status: 'pending', dispute: false };
  if (inserted.outcome === 'failed') return errorState(CLAIM_COPY.saveFailed);

  const result = await approveClaimWithClient(admin, {
    claimId: inserted.id,
    reviewerId: null,
    onlyIfUnclaimed: true,
    now: deps.now,
    send: deps.send,
  });
  if (result.ok) return { status: 'approved', slug: org.slug };

  if (result.error === 'organization_already_claimed') {
    // Claimed by someone else between the page and the click: the row becomes a dispute. The
    // admin queue also sees it as one from claimed_by, so a failed marker is logged, not shown.
    const marked = await admin
      .from('org_claims')
      .update({ note: DISPUTE_NOTE })
      .eq('id', inserted.id)
      .eq('status', 'pending');
    if (marked.error) {
      console.warn(
        `[claims] dispute note not saved on claim ${inserted.id}: ${marked.error.message}`,
      );
    }
    await pendingNotice(true);
    return { status: 'pending', dispute: true };
  }

  if (result.error === 'organization_hidden') {
    // Hidden by an admin between the page and the click. Nothing was approved, the pending row is
    // taken back so nothing waits in the admin queue, and no claim received email goes out.
    const removed = await admin
      .from('org_claims')
      .delete()
      .eq('id', inserted.id)
      .eq('status', 'pending');
    if (removed.error) {
      console.warn(
        `[claims] claim ${inserted.id} on a hidden organization not removed: ${removed.error.message}`,
      );
    }
    return errorState(CLAIM_COPY.hidden);
  }

  // The approval could not finish and was undone, so the pending row waits for an admin and
  // claimReceived ("nothing on the profile changes until the claim is approved") is true. When
  // the undo failed too, that email would not be, so it is not sent.
  if (result.error !== 'partially_applied') await pendingNotice(false);
  return { status: 'pending', dispute: false };
}

const documentSchema = z.object({
  evidencePath: z.string().trim().min(1).max(300),
  note: claimNoteSchema,
});

/**
 * Path 2, a document. The browser has already uploaded the file to claim-evidence under
 * <user id>/<org id>/ (the storage policy allows a claimant to write only under their own id);
 * this checks the path belongs to this person and this organization, that the file is there, and
 * records a pending claim for an admin.
 */
export async function submitDocumentClaim(
  input: { slug: unknown; evidencePath: unknown; note: unknown },
  deps: ClaimDeps,
): Promise<ClaimFormState> {
  const rawNote = typeof input.note === 'string' ? input.note : null;
  const parsed = documentSchema.safeParse({
    evidencePath: typeof input.evidencePath === 'string' ? input.evidencePath : '',
    note: rawNote ?? undefined,
  });
  if (!parsed.success) {
    const noteIssue = parsed.error.issues.find((issue) => issue.path[0] === 'note');
    return errorState(noteIssue?.message ?? CLAIM_COPY.uploadMissing, rawNote);
  }
  const { evidencePath, note } = parsed.data;

  const prepared = await prepare(deps, input.slug, note);
  if (!prepared.ok) return prepared.done;
  const { supabase, org, viewer, state } = prepared;
  if (state.kind === 'owner') return errorState(CLAIM_COPY.owner, note);
  if (state.kind !== 'open') return closedState(state, note);

  if (!isEvidencePathFor(evidencePath, viewer.userId, org.id)) {
    return errorState(CLAIM_COPY.uploadMissing, note);
  }
  const { folder, file } = splitEvidencePath(evidencePath);
  const listed = await supabase.storage
    .from(EVIDENCE_BUCKET)
    .list(folder, { search: file, limit: 10 });
  if (listed.error || !(listed.data ?? []).some((entry) => entry.name === file)) {
    return errorState(CLAIM_COPY.uploadMissing, note);
  }

  const inserted = await insertPendingClaim(supabase, {
    org_id: org.id,
    user_id: viewer.userId,
    method: 'document',
    evidence_path: evidencePath,
    note: claimNote(note, state.dispute),
  });
  if (inserted.outcome === 'failed') return errorState(CLAIM_COPY.saveFailed, note);
  if (inserted.outcome === 'inserted') {
    await notifyClaimPending({
      to: viewer.email,
      name: viewer.fullName,
      orgName: org.name,
      method: 'document',
      dispute: state.dispute,
      send: deps.send,
    });
  }
  return { status: 'pending', dispute: state.dispute };
}
