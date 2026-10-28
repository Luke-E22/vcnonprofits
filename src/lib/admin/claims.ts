// The claims queue (SPEC 5.10, 5.12): pending claims oldest first with a ten-minute signed link to
// the evidence in the private claim-evidence bucket, and the resolved claims newest first. The
// decisions themselves go through approveClaim and rejectClaim in src/lib/claims/review.ts.

import 'server-only';

import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { asSingle, embeddedEmail } from './rows';

export const EVIDENCE_BUCKET = 'claim-evidence';
/** How long an evidence link works: ten minutes. */
export const EVIDENCE_LINK_SECONDS = 600;
export const RESOLVED_CLAIMS_LIMIT = 50;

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
  organization: {
    id: string;
    name: string;
    slug: string;
    ein: string;
    claimed_by: string | null;
  } | null;
  /** The organization is already claimed by someone else: SPEC 5.10 calls this a dispute. */
  dispute: boolean;
}

const CLAIM_COLUMNS =
  'id, org_id, user_id, status, method, evidence_path, note, created_at, reviewed_at, organizations(id, name, slug, ein, claimed_by), claimant:profiles!org_claims_user_id_fkey(email), reviewer:profiles!org_claims_reviewed_by_fkey(email)';

function toClaimRow(row: Record<string, unknown>): AdminClaimRow {
  const organization = asSingle<AdminClaimRow['organization']>(row.organizations);
  const claimantId = String(row.user_id);
  return {
    id: String(row.id),
    status: String(row.status),
    method: String(row.method),
    note: (row.note as string | null) ?? null,
    evidencePath: (row.evidence_path as string | null) ?? null,
    evidenceUrl: null,
    createdAt: String(row.created_at),
    reviewedAt: (row.reviewed_at as string | null) ?? null,
    claimantId,
    claimantEmail: embeddedEmail(row.claimant),
    reviewerEmail: embeddedEmail(row.reviewer),
    organization,
    dispute: Boolean(organization?.claimed_by && organization.claimed_by !== claimantId),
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

export async function listPendingClaims(admin: AdminSupabaseClient): Promise<AdminClaimRow[]> {
  const { data, error } = await admin
    .from('org_claims')
    .select(CLAIM_COLUMNS)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  if (error) throw new Error(`Could not read pending claims: ${error.message}`);
  const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).map(toClaimRow);
  return Promise.all(
    rows.map(async (row) =>
      row.evidencePath ? { ...row, evidenceUrl: await evidenceLink(admin, row.evidencePath) } : row,
    ),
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
