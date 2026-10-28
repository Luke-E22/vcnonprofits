import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';

import { Markdown, PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import {
  hasConfirmMarker,
  hasPlaceholder,
  hasPolicyTags,
  PolicyTags,
  SignOnPanel,
} from '@/components/policy';
import { getSignOnViewer } from '@/components/policy/viewer';
import { Container, Section } from '@/components/site';
import { site } from '@/config/site';
import { data, isPreviewMode } from '@/lib/data';

import { signOnAction } from './actions';

interface PositionPageProps {
  params: Promise<{ slug: string }>;
}

/** One read per request, shared by the metadata and the page. Drafts only in preview mode. */
const loadPosition = cache((slug: string) =>
  data.getPolicyPosition(slug, { includeDrafts: isPreviewMode() }),
);

export async function generateMetadata({ params }: PositionPageProps): Promise<Metadata> {
  const { slug } = await params;
  const position = await loadPosition(slug);
  if (!position) return { title: 'Policy Agenda' };
  return {
    title: position.title,
    description: position.summary ?? undefined,
    // A draft is only ever read in preview mode; keep it out of search results all the same.
    robots: position.status === 'draft' ? { index: false, follow: false } : undefined,
  };
}

/** The three fixed sections of every position, in this order (SPEC 5.9, BRAND.md). */
const SECTIONS = [
  { key: 'position_md', id: 'position', title: 'Position' },
  { key: 'evidence_md', id: 'evidence', title: 'Evidence' },
  { key: 'ask_md', id: 'the-ask', title: 'The ask' },
] as const;

function SectionBody({ id, text }: { id: string; text: string | null }) {
  if (!text || !text.trim()) {
    return <p className="t-body text-ink-muted">This section has not been written yet.</p>;
  }
  // Placeholder evidence is never shown as finished text: it sits inside a gold notice that says
  // it is not published (SPEC 13 Phase 7). A published position should never reach this branch.
  if (id === 'evidence' && hasPlaceholder(text)) {
    return (
      <Notice tone="gold" title="Evidence placeholders. Not published.">
        <Markdown>{text}</Markdown>
      </Notice>
    );
  }
  if (hasPlaceholder(text) || hasConfirmMarker(text)) {
    return (
      <Notice tone="gold" title="Items marked CONFIRM are placeholders. Not published.">
        <Markdown>{text}</Markdown>
      </Notice>
    );
  }
  return <Markdown>{text}</Markdown>;
}

export default async function PolicyPositionPage({ params }: PositionPageProps) {
  const { slug } = await params;
  const position = await loadPosition(slug);
  if (!position) notFound();

  const viewer = await getSignOnViewer(position.id);
  const tags = hasPolicyTags(position) ? (
    <PolicyTags status={position.status} deadline={position.deadline} />
  ) : undefined;

  return (
    <>
      <PageHeader
        eyebrow="Policy Agenda"
        title={position.title}
        lead={position.summary ?? undefined}
      >
        {tags}
      </PageHeader>
      <Section className="pt-0 md:pt-0">
        <Container className="grid gap-space-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:items-start">
          {/* Lead with the ask (BRAND.md): the sign-on panel comes before the letter in reading
              order and on a phone, and moves to the right column from lg. */}
          <SignOnPanel
            slug={position.slug}
            count={position.signOnCount}
            organizations={position.signedOrganizations}
            viewer={viewer}
            action={signOnAction}
            className="lg:sticky lg:top-space-5 lg:col-start-2 lg:row-start-1"
          />
          <article className="flex min-w-0 flex-col gap-space-7 lg:col-start-1 lg:row-start-1">
            {SECTIONS.map((section) => (
              <section
                key={section.id}
                aria-labelledby={section.id}
                className="flex flex-col gap-space-4"
              >
                <h2 id={section.id} className="t-heading-2">
                  {section.title}
                </h2>
                <SectionBody id={section.id} text={position[section.key]} />
              </section>
            ))}
            {/* Positions are signed by the coalition, never by a person (BRAND.md). */}
            <p className="t-body-strong border-t border-line pt-space-5">{site.name}</p>
          </article>
        </Container>
      </Section>
    </>
  );
}
