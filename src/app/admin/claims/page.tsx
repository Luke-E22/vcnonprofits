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
import { formatDateCard, formatEin } from '@/lib/data/format';
import { decideClaim } from './actions';

export const metadata: Metadata = {
  title: 'Claims',
  description: 'Review pending profile claims with their evidence, and see recent decisions.',
};

function OrganizationCell({ claim }: { claim: AdminClaimRow }) {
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
                    <OrganizationCell claim={claim} />
                  </AdminRowHeader>
                  <AdminCell className="break-all">
                    {claim.claimantEmail ?? 'No email on file'}
                    <span className="t-caption block text-ink-muted">
                      Sent {formatDateCard(claim.createdAt)}
                    </span>
                  </AdminCell>
                  <AdminCell>{CLAIM_METHOD_LABELS[claim.method] ?? claim.method}</AdminCell>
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
