// Deciding a claim (SPEC 5.10, 5.12): the admin claims queue calls approveClaim and rejectClaim,
// and the email domain path approves through the same code with no reviewer. Every write goes
// through the service role client, which the organizations and profiles guard triggers let
// through (auth.uid() is null for the service role).
//
// One account holds an organization at a time. The organization's claimed_by and every profile
// whose org_id points at it decide who may edit it, post for it and sign for it (RLS keys all of
// that on my_org_id()), so an approval also detaches anyone else attached to the organization:
// the claimant a dispute was decided against keeps their account, as a donor, and nothing else.
// No approval goes through on an organization an admin has hidden or merged (admin_hidden).
//
// Both functions are idempotent: deciding a claim the same way twice changes nothing and sends no
// second email. A claim decided the other way is left alone and reported as already_decided.
// supabase-js has no transactions, so an approval writes the organization, the claimant's
// profile, the detached profiles and then the claim row, and undoes the earlier writes when a
// later one fails. The claim stays pending and nothing shows on the profile; a retry starts over.

import 'server-only';

import { z } from 'zod';

import { claimApproved, claimRejected, sendEmail, siteUrl } from '@/lib/email';
import type { EmailMessage, SendEmailResult } from '@/lib/email';
import { createAdminClient, type AdminSupabaseClient } from '@/lib/supabase/admin';
import type { ClaimOrganizationColumn, Organization, ProfileRole } from '@/lib/supabase/types';

export interface ReviewClaimInput {
  claimId: string;
  reviewerId: string;
  /** For a rejection, the reason the claimant reads in the email. Stored on the claim either way. */
  note?: string | null;
}

export type ReviewClaimError =
  | 'invalid_input'
  | 'not_configured'
  | 'claim_not_found'
  | 'organization_not_found'
  | 'organization_hidden'
  | 'profile_not_found'
  | 'already_decided'
  | 'claimant_manages_another_organization'
  | 'organization_already_claimed'
  | 'database_error'
  | 'partially_applied';

export type ReviewClaimResult =
  | {
      ok: true;
      claimId: string;
      status: 'approved' | 'rejected';
      orgId: string;
      userId: string;
      /** True when the claim was already decided this way and nothing was written. */
      alreadyDone: boolean;
      /** True when the decision email went out. False when skipped, failed or not needed. */
      emailed: boolean;
      /**
       * On an approval that moved the profile from someone else (a dispute), who held it. Their
       * profile is detached from the organization in the same approval.
       */
      previousClaimantId: string | null;
    }
  | { ok: false; claimId: string; error: ReviewClaimError; message: string };

/** How a decision email is sent. Tests and callers may pass their own; the default is Resend. */
export type SendDecisionEmail = (message: EmailMessage) => Promise<SendEmailResult>;

export interface ApproveOptions {
  claimId: string;
  /** Null for the email domain path, which approves without a reviewer. */
  reviewerId: string | null;
  note?: string | null;
  /**
   * The email domain path sets this: the approval only goes through while the organization is
   * unclaimed (or already the claimant's), so a domain match can never take a profile from
   * someone else. An admin approving a dispute leaves it off.
   */
  onlyIfUnclaimed?: boolean;
  now?: Date;
  send?: SendDecisionEmail;
}

export interface RejectOptions {
  claimId: string;
  reviewerId: string;
  note?: string | null;
  now?: Date;
  send?: SendDecisionEmail;
}

export const REVIEW_NOTE_MAX_LENGTH = 1000;

const reviewInputSchema = z.object({
  claimId: z.uuid(),
  reviewerId: z.uuid(),
  note: z.string().trim().max(REVIEW_NOTE_MAX_LENGTH).nullish(),
});

const MESSAGES: Record<ReviewClaimError, string> = {
  invalid_input: 'That claim or reviewer id is not valid.',
  not_configured: 'The service role is not configured, so claims cannot be decided here.',
  claim_not_found: 'That claim does not exist.',
  organization_not_found: 'The organization on this claim no longer exists.',
  organization_hidden:
    'This organization is hidden from the site, so the claim was not approved. Unhide it first, or reject the claim.',
  profile_not_found: 'The person who made this claim no longer has an account.',
  already_decided: 'This claim was already decided the other way.',
  claimant_manages_another_organization:
    'The claimant already manages another organization. Remove that link from their profile first.',
  organization_already_claimed: 'Someone else holds this profile, so it was not approved.',
  database_error:
    'The database refused the change. Nothing changed and nothing was emailed. Try again.',
  partially_applied:
    "The approval stopped part way and could not be undone. Check the organization's claimed by and verified fields and the claimant's profile before you try again.",
};

/** The organization fields a claim decides, always written together (SPEC 4, 5.5, 5.10). */
type ClaimHold = Pick<Organization, ClaimOrganizationColumn>;

/** A profile attached to an organization through org_id. */
interface AttachedProfile {
  id: string;
  role: string;
  org_id: string | null;
}

type WriteResult = { error: { message: string } | null };
/** A write that puts back what an earlier write changed. */
type Undo = () => PromiseLike<WriteResult>;

function failure(claimId: string, error: ReviewClaimError, detail?: string): ReviewClaimResult {
  if (detail) console.warn(`[claims] ${error} for claim ${claimId}: ${detail}`);
  return { ok: false, claimId, error, message: MESSAGES[error] };
}

/** The role a profile keeps once it no longer manages an organization. */
function detachedRole(role: string): ProfileRole {
  return role === 'admin' ? 'admin' : 'donor';
}

/** The claim's note with the reviewer's note added, so the claimant's own words are kept. */
export function withReviewerNote(existing: string | null, note: string | null | undefined) {
  const added = note?.trim();
  if (!added) return existing;
  return existing ? `${existing}\n\nReviewer: ${added}` : `Reviewer: ${added}`;
}

async function readClaim(admin: AdminSupabaseClient, claimId: string) {
  return admin
    .from('org_claims')
    .select('id, org_id, user_id, status, method, note')
    .eq('id', claimId)
    .maybeSingle();
}

/** Every profile attached to the organization except the claimant's. */
async function readOtherAttached(admin: AdminSupabaseClient, orgId: string, claimantId: string) {
  const { data, error } = await admin
    .from('profiles')
    .select('id, role, org_id')
    .eq('org_id', orgId);
  if (error) return { error, profiles: [] as AttachedProfile[] };
  const profiles = ((data ?? []) as AttachedProfile[]).filter((row) => row.id !== claimantId);
  return { error: null, profiles };
}

/** Runs the undo writes newest first. False when any of them failed. */
async function undoAll(claimId: string, undo: Undo[]): Promise<boolean> {
  let clean = true;
  for (const step of [...undo].reverse()) {
    try {
      const { error } = await step();
      if (error) {
        clean = false;
        console.warn(`[claims] undo failed for claim ${claimId}: ${error.message}`);
      }
    } catch (error) {
      clean = false;
      console.warn(`[claims] undo failed for claim ${claimId}: ${String(error)}`);
    }
  }
  return clean;
}

/** Undoes the writes so far and reports the failure, or that the undo failed too. */
async function abandon(
  claimId: string,
  undo: Undo[],
  error: ReviewClaimError,
  detail?: string,
): Promise<ReviewClaimResult> {
  const clean = await undoAll(claimId, undo);
  return clean ? failure(claimId, error, detail) : failure(claimId, 'partially_applied', detail);
}

/**
 * Why the approval's organization write matched no row, read again after it: an admin hid or
 * merged the profile, it is gone, or (on the email domain path) someone else claimed it. Nothing
 * was written, so every answer leaves the claim pending.
 */
async function whyOrganizationWriteMissed(
  admin: AdminSupabaseClient,
  orgId: string,
  onlyIfUnclaimed: boolean,
): Promise<{ error: ReviewClaimError; detail?: string }> {
  const { data, error } = await admin
    .from('organizations')
    .select('id, admin_hidden')
    .eq('id', orgId)
    .maybeSingle();
  if (error) return { error: 'database_error', detail: error.message };
  if (!data) return { error: 'organization_not_found' };
  if (data.admin_hidden) return { error: 'organization_hidden' };
  if (onlyIfUnclaimed) return { error: 'organization_already_claimed' };
  return { error: 'database_error', detail: 'the organization changed during the approval' };
}

async function deliver(
  send: SendDecisionEmail,
  to: string | null,
  content: { subject: string; text: string; html: string },
): Promise<boolean> {
  if (!to) return false;
  const result = await send({ to, ...content });
  return 'sent' in result;
}

/** Approves a pending claim on an existing service role client. */
export async function approveClaimWithClient(
  admin: AdminSupabaseClient,
  options: ApproveOptions,
): Promise<ReviewClaimResult> {
  const { claimId, reviewerId, note, onlyIfUnclaimed = false } = options;
  const now = (options.now ?? new Date()).toISOString();
  const send = options.send ?? sendEmail;

  const claimRead = await readClaim(admin, claimId);
  if (claimRead.error) return failure(claimId, 'database_error', claimRead.error.message);
  const claim = claimRead.data;
  if (!claim) return failure(claimId, 'claim_not_found');

  const done = {
    ok: true as const,
    claimId,
    status: 'approved' as const,
    orgId: claim.org_id,
    userId: claim.user_id,
  };
  if (claim.status === 'approved') {
    return { ...done, alreadyDone: true, emailed: false, previousClaimantId: null };
  }
  if (claim.status !== 'pending') return failure(claimId, 'already_decided');

  const [orgRead, profileRead] = await Promise.all([
    admin
      .from('organizations')
      .select('id, name, claimed_by, verified, verified_at, admin_hidden')
      .eq('id', claim.org_id)
      .maybeSingle(),
    admin.from('profiles').select('id, email, role, org_id').eq('id', claim.user_id).maybeSingle(),
  ]);
  if (orgRead.error) return failure(claimId, 'database_error', orgRead.error.message);
  if (profileRead.error) return failure(claimId, 'database_error', profileRead.error.message);
  const org = orgRead.data;
  const profile = profileRead.data;
  if (!org) return failure(claimId, 'organization_not_found');
  // An admin hid the profile or merged it into another: nobody is given a profile that is not
  // public. A rejection still goes through, so the queue can be cleared.
  if (org.admin_hidden) return failure(claimId, 'organization_hidden');
  if (!profile) return failure(claimId, 'profile_not_found');
  if (profile.org_id && profile.org_id !== org.id) {
    return failure(claimId, 'claimant_manages_another_organization');
  }

  const previousClaimantId =
    org.claimed_by && org.claimed_by !== claim.user_id ? org.claimed_by : null;
  if (onlyIfUnclaimed && previousClaimantId) {
    return failure(claimId, 'organization_already_claimed');
  }

  const attached = await readOtherAttached(admin, org.id, claim.user_id);
  if (attached.error) return failure(claimId, 'database_error', attached.error.message);
  if (onlyIfUnclaimed && attached.profiles.length > 0) {
    // Someone still manages this profile even though claimed_by is empty (an admin attached
    // them by hand). A domain match does not take it from them; an admin decides.
    return failure(claimId, 'organization_already_claimed');
  }

  const undo: Undo[] = [];

  // 1. The organization: claimed, verified, and the date the profile shows (SPEC 5.5).
  const before: ClaimHold = {
    claimed_by: org.claimed_by,
    verified: org.verified,
    verified_at: org.verified_at ?? null,
  };
  const hold: ClaimHold = { claimed_by: claim.user_id, verified: true, verified_at: now };
  // Only while the profile is still listed: a hide or merge that lands after the read above
  // matches no row here, so a profile that is not public is never claimed or verified.
  let orgUpdate = admin
    .from('organizations')
    .update(hold)
    .eq('id', org.id)
    .eq('admin_hidden', false);
  if (onlyIfUnclaimed) {
    orgUpdate = orgUpdate.or(`claimed_by.is.null,claimed_by.eq.${claim.user_id}`);
  }
  const orgWrite = await orgUpdate.select('id');
  if (orgWrite.error) return failure(claimId, 'database_error', orgWrite.error.message);
  if ((orgWrite.data ?? []).length === 0) {
    const missed = await whyOrganizationWriteMissed(admin, org.id, onlyIfUnclaimed);
    return failure(claimId, missed.error, missed.detail);
  }
  undo.push(() =>
    admin.from('organizations').update(before).eq('id', org.id).eq('claimed_by', claim.user_id),
  );

  // 2. The claimant: a member of this organization. An admin keeps the admin role.
  const profileWrite = await admin
    .from('profiles')
    .update({ role: profile.role === 'admin' ? 'admin' : 'member', org_id: org.id })
    .eq('id', profile.id)
    .select('id');
  if (profileWrite.error) {
    return abandon(claimId, undo, 'database_error', profileWrite.error.message);
  }
  undo.push(() =>
    admin
      .from('profiles')
      .update({ role: profile.role, org_id: profile.org_id })
      .eq('id', profile.id)
      .eq('org_id', org.id),
  );

  // 3. Everyone else attached to the organization, the displaced claimant of a dispute first
  //    among them: no longer able to edit, post or sign for it.
  for (const other of attached.profiles) {
    const detach = await admin
      .from('profiles')
      .update({ role: detachedRole(other.role), org_id: null })
      .eq('id', other.id)
      .eq('org_id', org.id)
      .select('id');
    if (detach.error) return abandon(claimId, undo, 'database_error', detach.error.message);
    undo.push(() =>
      admin
        .from('profiles')
        .update({ role: other.role, org_id: org.id })
        .eq('id', other.id)
        .is('org_id', null),
    );
  }

  // 4. The claim, last, and only while it is still pending.
  const claimWrite = await admin
    .from('org_claims')
    .update({
      status: 'approved',
      reviewed_by: reviewerId,
      reviewed_at: now,
      note: withReviewerNote(claim.note, note),
    })
    .eq('id', claimId)
    .eq('status', 'pending')
    .select('id');
  if (claimWrite.error) return abandon(claimId, undo, 'database_error', claimWrite.error.message);
  if ((claimWrite.data ?? []).length === 0) {
    // Decided by someone else between the read and the write.
    const again = await readClaim(admin, claimId);
    if (again.data?.status === 'approved') {
      // The other approval made the same writes; keep them.
      return { ...done, alreadyDone: true, emailed: false, previousClaimantId: null };
    }
    return abandon(claimId, undo, 'already_decided');
  }

  const emailed = await deliver(
    send,
    profile.email,
    claimApproved({ orgName: org.name, joinUrl: `${siteUrl()}/join` }),
  );
  return { ...done, alreadyDone: false, emailed, previousClaimantId };
}

/**
 * Takes the organization back from a claimant whose approval stopped part way and could not be
 * undone, before their claim is rejected: a rejected claimant never keeps a hold. The hold goes
 * back to the latest approved claimant who is still attached, or else to nobody, with verified
 * left only on a founding partner (seeded verified, SPEC 6.4).
 */
async function releaseHold(
  admin: AdminSupabaseClient,
  org: { id: string; founding_partner: boolean },
  claimant: { id: string; role: string; org_id: string | null },
): Promise<WriteResult> {
  const [approvedRead, attached] = await Promise.all([
    admin
      .from('org_claims')
      .select('user_id, reviewed_at')
      .eq('org_id', org.id)
      .eq('status', 'approved')
      .order('reviewed_at', { ascending: false }),
    readOtherAttached(admin, org.id, claimant.id),
  ]);
  if (approvedRead.error) return { error: approvedRead.error };
  if (attached.error) return { error: attached.error };

  const attachedIds = new Set(attached.profiles.map((row) => row.id));
  const holder = (approvedRead.data ?? []).find(
    (row) => row.user_id !== claimant.id && attachedIds.has(row.user_id),
  );
  const hold: ClaimHold = holder
    ? { claimed_by: holder.user_id, verified: true, verified_at: holder.reviewed_at }
    : { claimed_by: null, verified: org.founding_partner, verified_at: null };

  const orgWrite = await admin
    .from('organizations')
    .update(hold)
    .eq('id', org.id)
    .eq('claimed_by', claimant.id);
  if (orgWrite.error) return orgWrite;
  if (claimant.org_id !== org.id) return { error: null };
  return admin
    .from('profiles')
    .update({ role: detachedRole(claimant.role), org_id: null })
    .eq('id', claimant.id)
    .eq('org_id', org.id);
}

/** Rejects a pending claim on an existing service role client. */
export async function rejectClaimWithClient(
  admin: AdminSupabaseClient,
  options: RejectOptions,
): Promise<ReviewClaimResult> {
  const { claimId, reviewerId, note } = options;
  const now = (options.now ?? new Date()).toISOString();
  const send = options.send ?? sendEmail;

  const claimRead = await readClaim(admin, claimId);
  if (claimRead.error) return failure(claimId, 'database_error', claimRead.error.message);
  const claim = claimRead.data;
  if (!claim) return failure(claimId, 'claim_not_found');

  const done = {
    ok: true as const,
    claimId,
    status: 'rejected' as const,
    orgId: claim.org_id,
    userId: claim.user_id,
    previousClaimantId: null,
  };
  if (claim.status === 'rejected') return { ...done, alreadyDone: true, emailed: false };
  if (claim.status !== 'pending') return failure(claimId, 'already_decided');

  const [orgRead, profileRead] = await Promise.all([
    admin
      .from('organizations')
      .select('id, name, claimed_by, founding_partner')
      .eq('id', claim.org_id)
      .maybeSingle(),
    admin.from('profiles').select('id, email, role, org_id').eq('id', claim.user_id).maybeSingle(),
  ]);
  if (orgRead.error) return failure(claimId, 'database_error', orgRead.error.message);
  if (profileRead.error) return failure(claimId, 'database_error', profileRead.error.message);
  const org = orgRead.data;
  const profile = profileRead.data;

  // A pending claim and an approved one by the same person cannot both exist (the open claim
  // index), so an organization held by this claimant is left from an approval that failed.
  if (org && org.claimed_by === claim.user_id) {
    const released = await releaseHold(
      admin,
      { id: org.id, founding_partner: Boolean(org.founding_partner) },
      {
        id: claim.user_id,
        role: profile?.role ?? 'donor',
        org_id: profile?.org_id ?? null,
      },
    );
    if (released.error) return failure(claimId, 'database_error', released.error.message);
  }

  const claimWrite = await admin
    .from('org_claims')
    .update({
      status: 'rejected',
      reviewed_by: reviewerId,
      reviewed_at: now,
      note: withReviewerNote(claim.note, note),
    })
    .eq('id', claimId)
    .eq('status', 'pending')
    .select('id');
  if (claimWrite.error) return failure(claimId, 'database_error', claimWrite.error.message);
  if ((claimWrite.data ?? []).length === 0) {
    const again = await readClaim(admin, claimId);
    if (again.data?.status === 'rejected') return { ...done, alreadyDone: true, emailed: false };
    return failure(claimId, 'already_decided');
  }

  const emailed = org?.name
    ? await deliver(
        send,
        profile?.email ?? null,
        claimRejected({ orgName: org.name, note: note?.trim() || null }),
      )
    : false;
  return { ...done, alreadyDone: false, emailed };
}

function parseInput(input: ReviewClaimInput) {
  return reviewInputSchema.safeParse({
    claimId: input?.claimId,
    reviewerId: input?.reviewerId,
    note: input?.note,
  });
}

/**
 * Approves a claim for the admin queue: the claim approved with reviewed_by and reviewed_at; the
 * organization's claimed_by, verified and verified_at; the claimant's profile role member and
 * org_id; anyone else attached to the organization detached; then the claimApproved email.
 */
export async function approveClaim({
  claimId,
  reviewerId,
  note,
}: ReviewClaimInput): Promise<ReviewClaimResult> {
  const parsed = parseInput({ claimId, reviewerId, note });
  if (!parsed.success) return failure(String(claimId ?? ''), 'invalid_input');
  const admin = createAdminClient();
  if (!admin) return failure(parsed.data.claimId, 'not_configured');
  return approveClaimWithClient(admin, {
    claimId: parsed.data.claimId,
    reviewerId: parsed.data.reviewerId,
    note: parsed.data.note ?? null,
  });
}

/** Rejects a claim for the admin queue and sends claimRejected with the note. */
export async function rejectClaim({
  claimId,
  reviewerId,
  note,
}: ReviewClaimInput): Promise<ReviewClaimResult> {
  const parsed = parseInput({ claimId, reviewerId, note });
  if (!parsed.success) return failure(String(claimId ?? ''), 'invalid_input');
  const admin = createAdminClient();
  if (!admin) return failure(parsed.data.claimId, 'not_configured');
  return rejectClaimWithClient(admin, {
    claimId: parsed.data.claimId,
    reviewerId: parsed.data.reviewerId,
    note: parsed.data.note ?? null,
  });
}
