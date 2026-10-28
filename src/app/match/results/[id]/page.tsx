import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ChevronDown, ChevronUp } from 'lucide-react';

import { EmptyState, PageHeader } from '@/components/content';
import { EmailMatchesForm, ShareLink } from '@/components/match';
import { Container, Section } from '@/components/site';
import { Button, OrgCard } from '@/components/ui';
import { orgToCardProps } from '@/lib/data/format';
import { FEATURED_DISCLOSURE } from '@/lib/email/templates/quiz-results';

import { emailMyMatches } from './actions';
import { moreMatchesLabel, resultsLead, resultsSourceCaption } from './copy';
import { loadMatchResults, readSourceMonth, type MatchCard } from './load';

// Results are public by their unguessable id so donors can share them (SPEC 4), but they are
// one person's answers, so search engines are asked not to index them.
export const metadata: Metadata = {
  title: 'Your matches',
  description: 'Ventura County nonprofits matched to your Donor Match answers.',
  robots: { index: false },
};

/**
 * The top results sit three in a row (SPEC 5.3) from the lg breakpoint, where three cards still
 * get close to card-min, and stack in rank order below it, so a third card never sits alone on a
 * second row. The five more use the Directory grid.
 */
const TOP_ROW_CLASS = 'grid grid-cols-1 gap-space-5 lg:grid-cols-3';

function MatchGrid({
  cards,
  labelledBy,
  className = 'vcn-org-grid',
}: {
  cards: readonly MatchCard[];
  labelledBy: string;
  className?: string;
}) {
  return (
    <ul role="list" aria-labelledby={labelledBy} className={className}>
      {cards.map((card) => (
        <li
          key={card.org.id}
          className="flex flex-col gap-space-2 [&>.vcn-org]:max-w-none [&>.vcn-org]:min-w-0 [&>.vcn-org]:flex-1"
        >
          <OrgCard {...orgToCardProps(card.org)} featured={card.featured} />
          {card.why ? (
            <p className="t-body-sm text-ink-muted">
              <span className="font-semibold text-ink">Why this matched:</span> {card.why}
            </p>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

export default async function MatchResultsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const loaded = await loadMatchResults(id);
  if (!loaded) notFound();
  const { result, shown, more } = loaded;
  // Every card shows IRS figures (revenue band, city, cause areas), so each list carries the source,
  // plus ProPublica for a card whose revenue came from a newer return, dated by its tax period
  // when the card carries one.
  const asOf = await readSourceMonth();
  const shownCaption = resultsSourceCaption(
    asOf,
    shown.map((card) => card.org),
  );
  const moreCaption = resultsSourceCaption(
    asOf,
    more.map((card) => card.org),
  );
  const lead = resultsLead(shown.length);

  return (
    <>
      <PageHeader title="Your matches" lead={lead ?? undefined} />
      <Section className="pt-0 md:pt-0">
        <Container className="flex flex-col gap-space-7">
          <section aria-labelledby="match-top-heading" className="flex flex-col gap-space-4">
            <h2 id="match-top-heading" className="sr-only">
              Your top matches
            </h2>
            {shown.length > 0 ? (
              <MatchGrid cards={shown} labelledBy="match-top-heading" className={TOP_ROW_CLASS} />
            ) : (
              <EmptyState
                title="These matches are no longer listed"
                body="The organizations in this result have left the Directory. Retake the quiz for new matches."
                action={{ label: 'Retake the quiz', href: '/match' }}
              />
            )}
            <div className="flex flex-col gap-space-1">
              {/* SPEC 5.3 and 12: the disclosure always renders, Featured result or not. */}
              <p className="t-caption text-ink-muted">{FEATURED_DISCLOSURE}</p>
              {shown.length > 0 ? <p className="t-caption text-ink-muted">{shownCaption}</p> : null}
            </div>
          </section>

          {more.length > 0 ? (
            <details className="group">
              <summary className="vcn-btn vcn-btn-secondary w-fit list-none [&::-webkit-details-marker]:hidden">
                <span className="group-open:hidden">{moreMatchesLabel(more.length)}</span>
                <span className="hidden group-open:inline">Hide these matches</span>
                <ChevronDown
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  focusable="false"
                  className="group-open:hidden"
                />
                <ChevronUp
                  size={16}
                  strokeWidth={1.75}
                  aria-hidden="true"
                  focusable="false"
                  className="hidden group-open:block"
                />
              </summary>
              <div className="mt-space-5 flex flex-col gap-space-4">
                <h2 id="match-more-heading" className="t-heading-2">
                  More matches
                </h2>
                <MatchGrid cards={more} labelledBy="match-more-heading" />
                <p className="t-caption text-ink-muted">{moreCaption}</p>
              </div>
            </details>
          ) : null}

          <div className="flex flex-wrap items-start gap-space-3">
            <Button variant="quiet" href="/match">
              Retake the quiz
            </Button>
            <ShareLink />
          </div>

          <section aria-labelledby="match-email-heading" className="flex flex-col gap-space-4">
            <h2 id="match-email-heading" className="t-heading-2">
              Get your matches by email
            </h2>
            <EmailMatchesForm resultId={result.id} action={emailMyMatches} />
          </section>
        </Container>
      </Section>
    </>
  );
}
