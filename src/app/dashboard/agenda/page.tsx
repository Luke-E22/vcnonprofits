import type { Metadata } from 'next';
import Link from 'next/link';

import { ActionButton } from '@/components/dashboard/ActionButton';
import { DashboardUnavailable } from '@/components/dashboard/DashboardUnavailable';
import { Notice } from '@/components/form';
import { Tag } from '@/components/ui';
import { data } from '@/lib/data';
import { formatDateCard, formatDateLong } from '@/lib/data/format';

import { loadMemberPage } from '../_lib/member';
import { signOnEligibility } from '../_lib/sign-on';
import { hiddenProfileReason, profileVisibility } from '../_lib/visibility';
import { signOn, withdrawSignOn } from './actions';

export const metadata: Metadata = {
  title: 'Your Policy Agenda sign-ons',
  description:
    'The Policy Agenda positions your organization has signed, and the open positions it can sign.',
  robots: { index: false, follow: false },
};

type SignOnRow = { id: string; position_id: string; signed_at: string };

/** SPEC 5.9, word for word: what everyone without a verified organization sees instead of Sign on. */
const CLAIM_TO_SIGN_MESSAGE = 'Claim your profile to sign on.';

/** In place of Sign on for a verified organization whose profile the public cannot see. */
const HIDDEN_PROFILE_SIGN_MESSAGE = 'Sign on is closed while your profile is hidden.';

export default async function DashboardAgendaPage() {
  const page = await loadMemberPage('/dashboard/agenda');
  if (page.kind !== 'ready') return <DashboardUnavailable reason={page.kind} />;
  const { supabase, orgId, organization } = page;
  // Sign on only for a verified organization whose profile is public, the rule the action and the
  // position page apply: a hidden profile's signature would count without being listed.
  const eligibility = signOnEligibility(organization);
  const hiddenReason = hiddenProfileReason(profileVisibility(organization));

  const [positions, signOnsResult] = await Promise.all([
    data.listPolicyPositions(),
    supabase
      .from('sign_ons')
      .select('id, position_id, signed_at')
      .eq('org_id', orgId)
      .order('signed_at', { ascending: false }),
  ]);
  const signOns = (signOnsResult.data ?? []) as SignOnRow[];
  const byId = new Map(positions.map((position) => [position.id, position]));
  const signedIds = new Set(signOns.map((row) => row.position_id));
  const open = positions.filter(
    (position) => position.status === 'published' && !signedIds.has(position.id),
  );

  return (
    <div className="flex flex-col gap-space-9">
      {eligibility === 'not_verified' ? (
        <Notice tone="gold" title="Only verified organizations can sign the Policy Agenda.">
          <p>
            Your organization&apos;s claim is not verified yet. Once it is, a Sign on button appears
            on each open position below.
          </p>
        </Notice>
      ) : eligibility === 'not_public' ? (
        <Notice tone="gold" title="Your organization cannot sign while its profile is hidden.">
          <p>{hiddenReason} Sign on comes back once the profile is public again.</p>
        </Notice>
      ) : null}

      <section aria-labelledby="signed-heading" className="flex flex-col gap-space-4">
        <h2 id="signed-heading" className="t-heading-2 text-ink">
          Positions you signed
        </h2>
        {signOnsResult.error ? (
          <Notice
            tone="alert"
            title="We could not load your sign-ons. Reload the page in a minute."
          />
        ) : signOns.length === 0 ? (
          <p className="t-body text-ink-muted">Your organization has not signed a position yet.</p>
        ) : (
          <ul className="flex flex-col border-t border-line">
            {signOns.map((row) => {
              const position = byId.get(row.position_id);
              const title = position?.title ?? 'A position that is no longer published';
              return (
                <li
                  key={row.id}
                  className="flex flex-col gap-space-3 border-b border-line py-space-4 md:flex-row md:items-start md:justify-between"
                >
                  <div className="flex min-w-0 flex-col gap-space-1">
                    <p className="t-body-strong text-ink">
                      {position ? (
                        <Link
                          href={`/about/policy/${position.slug}`}
                          className="text-ink underline-offset-4 hover:text-pacific hover:underline"
                        >
                          {title}
                        </Link>
                      ) : (
                        title
                      )}
                    </p>
                    <p className="t-body-sm text-ink-muted">
                      Signed {formatDateLong(row.signed_at)}
                      {position?.status === 'adopted' ? '. Adopted.' : ''}
                    </p>
                  </div>
                  <ActionButton
                    action={withdrawSignOn}
                    fields={{ position_id: row.position_id }}
                    label="Withdraw"
                    pendingLabel="Withdrawing"
                    context={title}
                  />
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="open-heading" className="flex flex-col gap-space-4">
        <h2 id="open-heading" className="t-heading-2 text-ink">
          Open positions
        </h2>
        {open.length === 0 ? (
          <p className="t-body text-ink-muted">There is no open position to sign right now.</p>
        ) : (
          <ul className="flex flex-col gap-space-4">
            {open.map((position) => (
              <li
                key={position.id}
                className="flex flex-col gap-space-3 rounded-md border border-line bg-surface-raised p-space-5"
              >
                <div className="flex flex-wrap items-center gap-space-2">
                  <h3 className="t-heading-3 text-ink">
                    <Link
                      href={`/about/policy/${position.slug}`}
                      className="text-ink underline-offset-4 hover:text-pacific hover:underline"
                    >
                      {position.title}
                    </Link>
                  </h3>
                  {position.deadline ? (
                    <Tag tone="gold">Deadline {formatDateCard(position.deadline)}</Tag>
                  ) : null}
                </div>
                {position.summary ? (
                  <p className="t-body vcn-prose text-ink">{position.summary}</p>
                ) : null}
                <p className="t-body-sm text-ink-muted">
                  {position.signOnCount === 1
                    ? '1 organization has signed.'
                    : `${position.signOnCount} organizations have signed.`}
                </p>
                {eligibility === 'eligible' ? (
                  <ActionButton
                    action={signOn}
                    fields={{ position_id: position.id }}
                    label="Sign on"
                    pendingLabel="Signing"
                    context={position.title}
                    variant="secondary"
                  />
                ) : eligibility === 'not_public' ? (
                  <p className="t-body-strong text-ink">{HIDDEN_PROFILE_SIGN_MESSAGE}</p>
                ) : (
                  <p className="t-body-strong text-ink">{CLAIM_TO_SIGN_MESSAGE}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
