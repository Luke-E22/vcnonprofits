import type { Metadata } from 'next';
import Link from 'next/link';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { ClaimDecisionForm, ClaimDecisionQueue } from '@/components/admin/ClaimDecisionForm';
import {
  CLAIM_METHOD_LABELS,
  EVIDENCE_LINK_SECONDS,
  listPendingClaims,
  listResolvedClaims,
  RESOLVED_CLAIMS_LIMIT,
  type AdminClaimRow,
} from '@/lib/admin/claims';
import { getAdminContext } from '@/lib/admin/guard';
import { hostName } from '@/lib/claims/domain';
import { formatDateCard, formatEin } from '@/lib/data/format';
import { decideClaim } from './actions';

export const metadata: Metadata = {
  title: 'Claims',
  description: 'Review pending profile claims with their evidence, and see recent decisions.',
};

/** The id of the line that says why Approve will be refused, named by the Approve button. */
function approvalNoteId(claim: AdminClaimRow): string {
  return `approval-note-${claim.id}`;
}

/**
 * Why Approve will be refused on a pending claim: approveClaim refuses an organization an admin
 * hid or merged into another (organization_hidden). A rejection still goes through.
 */
function ApprovalNote({ claim }: { claim: AdminClaimRow }) {
  if (claim.approvalBlock === 'merged' && claim.mergedInto) {
    const target = claim.mergedInto.name ?? 'another organization';
    return (
      <span id={approvalNoteId(claim)} className="t-caption block text-gold">
        Merged into{' '}
        <Link
          href={`/admin/organizations/${claim.mergedInto.id}`}
          className="text-link underline underline-offset-2"
        >
          {target}
        </Link>
        , so Approve will be refused. Reject the claim.
      </span>
    );
  }
  if (claim.approvalBlock) {
    return (
      <span id={approvalNoteId(claim)} className="t-caption block text-gold">
        Hidden from the site, so Approve will be refused. Unhide it first, or reject the claim.
      </span>
    );
  }
  return null;
}

function OrganizationCell({ claim, pending }: { claim: AdminClaimRow; pending?: boolean }) {
  if (!claim.organization) return <>Organization removed</>;
  return (
    <>
      <Link
        href={`/admin/organizations/${claim.organization.id}`}
        className="text-link underline underline-offset-2"
      >
        {claim.organization.name}
      </Link>
      <span className="t-caption block font-mono text-ink-muted">
        EIN {formatEin(claim.organization.ein)}
      </span>
      {claim.dispute ? (
        <span className="t-caption block text-gold">Dispute: already claimed by someone else</span>
      ) : null}
      {pending ? <ApprovalNote claim={claim} /> : null}
    </>
  );
}

/**
 * The method, and for an email domain claim whether the claimant's email (profiles.email) is at
 * the organization's website domain by the claim page's rule. A pending domain claim that does not
 * match today either never passed that check or its email or website changed since.
 */
function MethodCell({ claim }: { claim: AdminClaimRow }) {
  const website = hostName(claim.organization?.website);
  return (
    <>
      {CLAIM_METHOD_LABELS[claim.method] ?? claim.method}
      {claim.domainMatched === null ? null : (
        <>
          {claim.domainMatched ? (
            <span className="t-caption block text-kelp">Domain matched</span>
          ) : (
            <span className="t-caption block text-gold">Domain does not match</span>
          )}
          <span className="t-caption block break-all text-ink-muted">
            {website ? `Website ${website}` : 'No website on file'}
          </span>
        </>
      )}
    </>
  );
}

export default async function AdminClaimsPage() {
  const context = await getAdminContext('/admin/claims');
  const heading = (
    <h2 id="claims-heading" className="t-heading-1">
      Claims
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="claims-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const [pending, resolved] = await Promise.all([
    listPendingClaims(context.admin),
    listResolvedClaims(context.admin),
  ]);

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="claims-heading" className="flex flex-col gap-space-5">
        {heading}
        <p className="t-body vcn-prose text-ink-muted">
          Pending claims, oldest first. Evidence links open the uploaded document and stop working
          after {EVIDENCE_LINK_SECONDS / 60} minutes; reload the page for a fresh one. The claimant
          is emailed when you decide, and the result shows here.
        </p>
        <ClaimDecisionQueue action={decideClaim}>
          {pending.length === 0 ? (
            <p className="t-body">No claims are waiting.</p>
          ) : (
            <AdminTable
              caption="Pending claims"
              columns={[
                'Organization',
                'Claimant',
                'Method',
                'Claimant note',
                'Evidence',
                'Decision',
              ]}
            >
              {pending.map((claim) => (
                <tr key={claim.id}>
                  <AdminRowHeader>
                    <OrganizationCell claim={claim} pending />
                  </AdminRowHeader>
                  <AdminCell className="break-all">
                    {claim.claimantEmail ?? 'No email on file'}
                    <span className="t-caption block text-ink-muted">
                      Sent {formatDateCard(claim.createdAt)}
                    </span>
                  </AdminCell>
                  <AdminCell>
                    <MethodCell claim={claim} />
                  </AdminCell>
                  <AdminCell className="min-w-48 whitespace-pre-line">
                    {claim.note ?? 'None'}
                  </AdminCell>
                  <AdminCell>
                    {claim.evidenceUrl ? (
                      <a
                        href={claim.evidenceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-link underline underline-offset-2"
                      >
                        Open evidence
                        <span className="sr-only">
                          {' '}
                          for {claim.organization?.name ?? 'this claim'} (opens in a new tab)
                        </span>
                      </a>
                    ) : claim.evidencePath ? (
                      'The evidence file could not be opened.'
                    ) : (
                      'None'
                    )}
                  </AdminCell>
                  <AdminCell className="min-w-72">
                    <ClaimDecisionForm
                      claimId={claim.id}
                      organizationName={claim.organization?.name ?? 'this organization'}
                      approveDescribedBy={claim.approvalBlock ? approvalNoteId(claim) : undefined}
                    />
                  </AdminCell>
                </tr>
              ))}
            </AdminTable>
          )}
        </ClaimDecisionQueue>
      </section>

      <section aria-labelledby="resolved-heading" className="flex flex-col gap-space-5">
        <h3 id="resolved-heading" className="t-heading-2">
          Resolved claims
        </h3>
        <p className="t-body-sm text-ink-muted">
          The latest {RESOLVED_CLAIMS_LIMIT}, newest first.
        </p>
        {resolved.length === 0 ? (
          <p className="t-body">No claims have been decided yet.</p>
        ) : (
          <AdminTable
            caption="Resolved claims"
            columns={[
              'Organization',
              'Claimant',
              'Method',
              'Decision',
              'Decided',
              'Reviewer',
              'Note',
            ]}
          >
            {resolved.map((claim) => (
              <tr key={claim.id}>
                <AdminRowHeader>
                  <OrganizationCell claim={claim} />
                </AdminRowHeader>
                <AdminCell className="break-all">
                  {claim.claimantEmail ?? 'No email on file'}
                </AdminCell>
                <AdminCell>{CLAIM_METHOD_LABELS[claim.method] ?? claim.method}</AdminCell>
                <AdminCell>{claim.status === 'approved' ? 'Approved' : 'Rejected'}</AdminCell>
                <AdminCell className="whitespace-nowrap">
                  {claim.reviewedAt ? formatDateCard(claim.reviewedAt) : 'Not recorded'}
                </AdminCell>
                <AdminCell className="break-all">
                  {claim.reviewerEmail ??
                    (claim.method === 'email_domain' ? 'Email domain match' : 'Not recorded')}
                </AdminCell>
                <AdminCell className="min-w-48 whitespace-pre-line">
                  {claim.note ?? 'None'}
                </AdminCell>
              </tr>
            ))}
          </AdminTable>
        )}
      </section>
    </div>
  );
}
