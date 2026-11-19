import type { Metadata } from 'next';
import type { ReactNode } from 'react';

import { EmptyState, PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { allSectorStats, SectorStats } from '@/components/home';
import { PositionCard } from '@/components/policy';
import { Container, Section } from '@/components/site';
import { site } from '@/config/site';
import { data, isPreviewMode } from '@/lib/data';

export const metadata: Metadata = {
  title: 'About',
  description:
    'Ventura County Nonprofits is a coalition for the nonprofits of Ventura County: the Policy Agenda, the Directory, News and Donor Match.',
};

function AboutSection({
  id,
  title,
  children,
  first = false,
}: {
  id: string;
  title: string;
  children: ReactNode;
  first?: boolean;
}) {
  return (
    <Section aria-labelledby={id} className={first ? 'pt-0 md:pt-0' : 'border-t border-line'}>
      <Container>
        {/* h2 in heading-1: the page's one h1 is the PageHeader title (SPEC 5.8). */}
        <h2 id={id} className="t-heading-1">
          {title}
        </h2>
        <div className="mt-space-5">{children}</div>
      </Container>
    </Section>
  );
}

/**
 * Who runs the coalition (SPEC 5.8), one sentence for the What we are section. [CONFIRM] Nobody
 * has said yet, and the answer depends on the entity type (SPEC 14 item 7), so it stays null and
 * nothing is said in its place. Preview mode shows a gold placeholder notice; the public page
 * leaves the sentence out until Luke supplies it.
 */
const WHO_RUNS_IT: string | null = null;

function ContactDetails() {
  const { contactEmail, mailingAddress, pressEmail } = site;
  // [CONFIRM] SPEC 14 item 8: Luke supplies the contact email, mailing address and press line in
  // src/config/site.ts. Until then the section says so and shows nothing else.
  if (!contactEmail && !mailingAddress && !pressEmail) {
    return <p className="t-body vcn-prose">Contact details are being finalized.</p>;
  }
  return (
    <dl className="grid gap-space-4 sm:grid-cols-[max-content_minmax(0,1fr)] sm:gap-x-space-6">
      {contactEmail ? (
        <>
          <dt className="t-body-strong">Email</dt>
          <dd className="t-body vcn-prose">
            <a href={`mailto:${contactEmail}`}>{contactEmail}</a>
          </dd>
        </>
      ) : null}
      {mailingAddress ? (
        <>
          <dt className="t-body-strong">Mailing address</dt>
          <dd className="t-body whitespace-pre-line">{mailingAddress}</dd>
        </>
      ) : null}
      {pressEmail ? (
        <>
          <dt className="t-body-strong">Press</dt>
          <dd className="t-body vcn-prose">
            <a href={`mailto:${pressEmail}`}>{pressEmail}</a>
          </dd>
        </>
      ) : null}
    </dl>
  );
}

export default async function AboutPage() {
  const preview = isPreviewMode();
  const [positions, stats] = await Promise.all([
    // Published and adopted positions, newest first; preview mode also reads the draft first
    // position, which every card marks with the Draft Tag.
    data.listPolicyPositions({ includeDrafts: preview }),
    data.getStats(),
  ]);
  const sectorNumbers = allSectorStats(stats);

  return (
    <>
      {/* A coalition for the county's nonprofits, never "of every nonprofit": membership is
          joined, positions are signed one organization at a time, and the Directory holds what
          the IRS import kept. */}
      <PageHeader
        title="About"
        lead="Ventura County Nonprofits is a coalition for the nonprofits of Ventura County."
      />

      <AboutSection id="what-we-are" title="What we are" first>
        <div className="t-body vcn-prose flex flex-col gap-space-4">
          <p>
            We bring nonprofits across the county together so they can speak with one voice to city
            councils, the Board of Supervisors and state agencies, and so donors, officials and the
            press can find them in one place.
          </p>
          <p>
            The coalition works through four parts. The Policy Agenda sets out the positions we take
            and how many organizations signed each one. The Directory lists nonprofits across the
            county, drawn from public IRS records, and every listing is free. News carries what
            members publish and the coalition&apos;s own announcements. Donor Match is a short quiz
            that points donors to organizations that fit what they care about.
          </p>
          {/* Luke's copy of November 18, 2026. It names Startup Ventura, a founding partner, as
              Luke's organization; SPEC 5.8 otherwise names founding partners only with their
              logos. The one followed link to lukeerickson.com: the footer credit is nofollow. It
              says who founded the coalition, not who runs it, so WHO_RUNS_IT stays open. */}
          <p>
            Ventura County Nonprofits was founded by{' '}
            <a href="https://lukeerickson.com/">Luke Erickson</a>, founder and executive director of{' '}
            <a href="https://startupventura.com">Startup Ventura</a>.
          </p>
          {WHO_RUNS_IT ? <p>{WHO_RUNS_IT}</p> : null}
        </div>
        {!WHO_RUNS_IT && preview ? (
          <Notice
            tone="gold"
            title="Who runs the coalition is still to be confirmed. Not published."
            className="vcn-prose mt-space-5"
          >
            <p>[CONFIRM who runs Ventura County Nonprofits, SPEC 5.8 and SPEC 14 item 7]</p>
          </Notice>
        ) : null}
      </AboutSection>

      <AboutSection id="policy-agenda" title="Policy Agenda">
        {positions.length > 0 ? (
          <>
            {/* Not "lists every organization": a signature from a profile that is no longer public
                is counted but not named (src/lib/data, SignOnPanel). */}
            <p className="t-body vcn-prose">
              Each position states the position, the evidence and the ask, and shows how many
              organizations signed it.
            </p>
            <ul className="mt-space-5 grid gap-space-5 md:grid-cols-2">
              {positions.map((position) => (
                <li key={position.id} className="flex [&>a]:flex-1">
                  <PositionCard position={position} />
                </li>
              ))}
            </ul>
          </>
        ) : (
          <EmptyState
            title="No positions published yet"
            body="The coalition's positions appear here once they are published."
          />
        )}
      </AboutSection>

      <AboutSection id="sector-numbers" title="Sector numbers">
        {sectorNumbers.length > 0 ? (
          <SectorStats stats={sectorNumbers} />
        ) : (
          <p className="t-body vcn-prose">No sector numbers are published yet.</p>
        )}
      </AboutSection>

      <AboutSection id="contact" title="Contact">
        <ContactDetails />
      </AboutSection>
    </>
  );
}
