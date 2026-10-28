// The claims queue (SPEC 5.10, 5.12): pending claims oldest first with a ten-minute signed link to
// the evidence in the private claim-evidence bucket, and the resolved claims newest first. The
// decisions themselves go through approveClaim and rejectClaim in src/lib/claims/review.ts.
//
// Two things the queue checks for the admin before they decide:
// - an email domain claim is held against the claim page's own rule (domainsMatch in
//   src/lib/claims/domain.ts) between the claimant's email, profiles.email, which mirrors
//   auth.users and cannot be edited from the client, and the organization's website. A pending
//   domain claim that does not match today either never passed that check (a forged row) or its
//   email or website changed since, so the queue says so;
// - a claim on an organization an admin hid or merged into another (admin_hidden, merged_into) is
//   one approveClaim refuses with organization_hidden, so the queue says so before Approve is
//   pressed. A rejection still goes through and clears the queue.

import 'server-only';

import { domainsMatch } from '@/lib/claims/domain';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { asSingle, embeddedEmail } from './rows';

export const EVIDENCE_BUCKET = 'claim-evidence';
/** How long an evidence link works: ten minutes. */
export const EVIDENCE_LINK_SECONDS = 600;
export const RESOLVED_CLAIMS_LIMIT = 50;

export interface AdminClaimOrganization {
  id: string;
  name: string;
  slug: string;
  ein: string;
  claimed_by: string | null;
  website: string | null;
  /** An admin hid the profile, or merged it into another organization. */
  admin_hidden: boolean;
  /** The organization a merge moved this one into, or null. */
  merged_into: string | null;
}

/**
 * Why approveClaim will refuse a claim, or null when nothing in the organization stops it: the
 * organization is merged into another, or hidden from the site by an admin.
 */
export type ClaimApprovalBlock = 'merged' | 'hidden' | null;

export interface AdminClaimRow {
  id: string;
  status: string;
  method: string;
  note: string | null;
  evidencePath: string | null;
  /** A signed link to the evidence, or null when there is none or the link could not be made. */
  evidenceUrl: string | null;
  createdAt: string;
  reviewedAt: string | null;
  claimantId: string;
  claimantEmail: string | null;
  reviewerEmail: string | null;
  organization: AdminClaimOrganization | null;
  /** The organization is already claimed by someone else: SPEC 5.10 calls this a dispute. */
  dispute: boolean;
  /**
   * For an email domain claim, whether the claimant's email is at the organization's website
   * domain by domainsMatch. Null for a document claim.
   */
  domainMatched: boolean | null;
  /** Set when approveClaim will refuse the claim (organization_hidden). */
  approvalBlock: ClaimApprovalBlock;
  /**
   * For a merged organization, the one it went into: its id, and its name when it could be read.
   * Read for pending claims only.
   */
  mergedInto: { id: string; name: string | null } | null;
}

const CLAIM_COLUMNS =
  'id, org_id, user_id, status, method, evidence_path, note, created_at, reviewed_at, organizations(id, name, slug, ein, claimed_by, website, admin_hidden, merged_into), claimant:profiles!org_claims_user_id_fkey(email), reviewer:profiles!org_claims_reviewed_by_fkey(email)';

function toOrganization(value: unknown): AdminClaimOrganization | null {
  const row = asSingle<Record<string, unknown>>(value);
  if (!row) return null;
  const text = (field: unknown): string | null =>
    typeof field === 'string' && field.trim() ? field : null;
  return {
    id: String(row.id),
    name: String(row.name ?? ''),
    slug: String(row.slug ?? ''),
    ein: String(row.ein ?? ''),
    claimed_by: text(row.claimed_by),
    website: text(row.website),
    admin_hidden: row.admin_hidden === true,
    merged_into: text(row.merged_into),
  };
}

/**
 * Whether approveClaim will refuse a claim on this organization. A merge always hides its source
 * as well, and unhiding a merged organization clears the merge, so either flag means the same
 * refusal; the merge is named first because it says where the profile went.
 */
export function approvalBlockFor(
  organization: Pick<AdminClaimOrganization, 'admin_hidden' | 'merged_into'> | null,
): ClaimApprovalBlock {
  if (!organization) return null;
  if (organization.merged_into) return 'merged';
  if (organization.admin_hidden) return 'hidden';
  return null;
}

function toClaimRow(row: Record<string, unknown>): AdminClaimRow {
  const organization = toOrganization(row.organizations);
  const claimantId = String(row.user_id);
  const method = String(row.method);
  const claimantEmail = embeddedEmail(row.claimant);
  return {
    id: String(row.id),
    status: String(row.status),
    method,
    note: (row.note as string | null) ?? null,
    evidencePath: (row.evidence_path as string | null) ?? null,
    evidenceUrl: null,
    createdAt: String(row.created_at),
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    claimantId,
    claimantEmail,
    reviewerEmail: embeddedEmail(row.reviewer),
    organization,
    dispute: Boolean(organization?.claimed_by && organization.claimed_by !== claimantId),
    domainMatched:
      method === 'email_domain' ? domainsMatch(claimantEmail, organization?.website) : null,
    approvalBlock: approvalBlockFor(organization),
    mergedInto: organization?.merged_into ? { id: organization.merged_into, name: null } : null,
  };
}

/** A signed evidence link, or null when the bucket refuses (a missing object, say). */
export async function evidenceLink(
  admin: AdminSupabaseClient,
  path: string,
): Promise<string | null> {
  const { data, error } = await admin.storage
    .from(EVIDENCE_BUCKET)
    .createSignedUrl(path, EVIDENCE_LINK_SECONDS);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

/**
 * The names of the organizations merges went into, by id. A failed read leaves them unnamed: the
 * queue still marks the claim and links the organization, so the admin is never left without it.
 */
async function mergeTargetNames(
  admin: AdminSupabaseClient,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const wanted = [...new Set(ids)];
  if (wanted.length === 0) return new Map();
  const { data, error } = await admin.from('organizations').select('id, name').in('id', wanted);
  if (error) return new Map();
  const names = new Map<string, string>();
  for (const row of (data ?? []) as Array<{ id?: unknown; name?: unknown }>) {
    if (typeof row.id === 'string' && typeof row.name === 'string' && row.name.trim()) {
      names.set(row.id, row.name);
    }
  }
  return names;
}

export async function listPendingClaims(admin: AdminSupabaseClient): Promise<AdminClaimRow[]> {
  const { data, error } = await admin
    .from('org_claims')
    .select(CLAIM_COLUMNS)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not read pending claims: ${error.message}`);
  const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toClaimRow);
  const targets = await mergeTargetNames(
    admin,
    rows.flatMap((row) => (row.mergedInto ? [row.mergedInto.id] : [])),
  );
  return Promise.all(
    rows.map(async (row) => {
      const named = row.mergedInto
        ? {
            ...row,
            mergedInto: { ...row.mergedInto, name: targets.get(row.mergedInto.id) ?? null },
          }
        : row;
      return named.evidencePath
        ? { ...named, evidenceUrl: await evidenceLink(admin, named.evidencePath) }
        : named;
    }),
  );
}

export async function listResolvedClaims(admin: AdminSupabaseClient): Promise<AdminClaimRow[]> {
  const { data, error } = await admin
    .from('org_claims')
    .select(CLAIM_COLUMNS)
    .neq('status', 'pending')
    .order('reviewed_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(RESOLVED_CLAIMS_LIMIT);
  if (error) throw new Error(`Could not read resolved claims: ${error.message}`);
  return ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toClaimRow);
}

export const CLAIM_METHOD_LABELS: Record<string, string> = {
  email_domain: 'Email domain',
  document: 'Document',
};
