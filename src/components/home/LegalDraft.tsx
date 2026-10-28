import type { ReactNode } from 'react';

import { PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { Container, Section } from '@/components/site';

/**
 * The placeholder body of /privacy and /terms until Luke supplies the final text (SPEC 12, 14
 * item 10): a gold notice that says so, then headings with a few plain sentences each that state
 * only what the code does. No deductibility claim, no tax status claim, nothing a lawyer has not
 * read. These pages are public, so the copy is in the coalition's voice: the [CONFIRM] markers
 * and SPEC references stay in code comments, never on the page.
 */
export const LEGAL_DRAFT_NOTICE = 'This page is a draft. Its final text is being prepared.';

/** The body of a section whose text waits on an open decision, such as the entity type. */
export const LEGAL_SECTION_PENDING = 'This section has not been written yet.';

export interface LegalDraftSection {
  id: string;
  heading: string;
  /** Left out when the section is pending. */
  body?: ReactNode;
  /** True while the text waits on an open decision: the section says it has not been written. */
  pending?: boolean;
}

export interface LegalDraftPageProps {
  title: string;
  lead: string;
  sections: readonly LegalDraftSection[];
}

export function LegalDraftPage({ title, lead, sections }: LegalDraftPageProps) {
  return (
    <>
      <PageHeader title={title} lead={lead} />
      <Section className="pt-0 md:pt-0">
        <Container className="flex flex-col gap-space-7">
          <Notice tone="gold" title={LEGAL_DRAFT_NOTICE} className="vcn-prose" />
          {sections.map((section) => (
            <section
              key={section.id}
              aria-labelledby={section.id}
              className="vcn-prose flex flex-col gap-space-3"
            >
              <h2 id={section.id} className="t-heading-2">
                {section.heading}
              </h2>
              {section.pending ? (
                <p className="t-body text-ink-muted">{LEGAL_SECTION_PENDING}</p>
              ) : (
                <p className="t-body">{section.body}</p>
              )}
            </section>
          ))}
        </Container>
      </Section>
    </>
  );
}

/** The contact sentence both pages end with, from src/config/site.ts. */
export function legalContactSentence(email: string | null): ReactNode {
  // [CONFIRM] SPEC 14 item 8: the contact email is null in src/config/site.ts until Luke sets it.
  if (!email) return 'Contact details are being finalized.';
  return (
    <>
      Write to <a href={`mailto:${email}`}>{email}</a>.
    </>
  );
}
