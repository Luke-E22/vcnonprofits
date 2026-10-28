import { Button } from '@/components/ui';
import type { OrgPick } from '@/lib/data/types';
import { formatEin } from '@/lib/data/format';

export interface ClaimResultsProps {
  results: readonly OrgPick[];
}

/** Search results on /claim: one row per organization with its city, EIN and the way to claim it. */
export function ClaimResults({ results }: ClaimResultsProps) {
  return (
    <section aria-labelledby="claim-results-heading" className="flex flex-col gap-space-3">
      <h2 id="claim-results-heading" className="t-heading-3">
        Matching organizations
      </h2>
      <ul className="divide-y divide-line border-y border-line">
        {results.map((org) => (
          <li
            key={org.id}
            className="flex flex-wrap items-center justify-between gap-x-space-5 gap-y-space-3 py-space-4"
          >
            <div className="flex min-w-0 flex-col gap-space-1">
              <p className="t-body-strong text-ink">{org.name}</p>
              <p className="t-body-sm text-ink-muted">
                {org.city_normalized ?? 'City not listed'}
                <span aria-hidden="true"> · </span>
                <span className="sr-only">, </span>
                EIN <span className="t-code">{formatEin(org.ein)}</span>
              </p>
            </div>
            {org.claimed ? (
              // A claimed profile can still be claimed by someone who runs the organization: it
              // goes to an admin as a dispute (SPEC 5.10).
              <div className="flex flex-wrap items-center gap-x-space-3">
                <p className="t-body-strong text-ink-muted">Claimed</p>
                <Button
                  href={`/claim/${org.slug}`}
                  variant="quiet"
                  aria-label={`Dispute the claim on ${org.name}`}
                >
                  Dispute
                </Button>
              </div>
            ) : (
              <Button
                href={`/claim/${org.slug}`}
                variant="secondary"
                aria-label={`Claim ${org.name}`}
              >
                Claim
              </Button>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
