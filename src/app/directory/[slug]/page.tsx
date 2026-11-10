import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { Markdown, PageHeader } from '@/components/content';
import { Notice } from '@/components/form';
import { Container } from '@/components/site';
import { Button, NewsItem, Tag } from '@/components/ui';
import { causeLabel } from '@/data/cause-areas';
import { nonCharityNote } from '@/data/irs-codes';
import { data } from '@/lib/data';
import {
  formatDateLong,
  formatEin,
  formatRevenueBandMeta,
  newsToItemProps,
} from '@/lib/data/format';

import {
  displayUrl,
  logoUrl,
  organizationJsonLd,
  profileDescription,
  profileDonateNote,
  profileFilingCaption,
  profileSourceCaption,
  safeExternalUrl,
  serializeJsonLd,
  verifiedAtOf,
} from './profile';

/** How many of an organization's stories the profile lists. */
const PROFILE_NEWS_LIMIT = 10;

interface ProfilePageProps {
  params: Promise<{ slug: string }>;
}

// generateMetadata and the page read the same row once per request.
const getOrganization = cache((slug: string) => data.getOrganizationBySlug(slug));

export async function generateMetadata({ params }: ProfilePageProps): Promise<Metadata> {
  const { slug } = await params;
  const org = await getOrganization(slug);
  if (!org) notFound();
  const description = profileDescription(org);
  const path = `/directory/${org.slug}`;
  // No images key: Next then attaches this segment's opengraph-image.tsx (the name on navy) and
  // twitter:image follows it. An images key here, even an empty one, would drop that image.
  return {
    title: org.name,
    description,
    alternates: { canonical: path },
    openGraph: { type: 'website', title: org.name, description, url: path },
  };
}

export default async function OrganizationPage({ params }: ProfilePageProps) {
  const { slug } = await params;
  const org = await getOrganization(slug);
  if (!org) notFound();

  const [news, stats] = await Promise.all([
    data.listNewsForOrganization(org.id, PROFILE_NEWS_LIMIT),
    data.getStats(),
  ]);

  const note = nonCharityNote(org.subsection);
  const mission = (org.mission ?? '').trim();
  const description = (org.description ?? '').trim();
  const website = safeExternalUrl(org.website);
  const donateUrl = safeExternalUrl(org.donate_url);
  const filingCaption = profileFilingCaption(org);
  const donateNote = profileDonateNote(org);
  // Versioned by updated_at, as the dashboard does: a replaced logo of the same type keeps its
  // storage path and is served with an hour's cache, so the bare URL would show the old one.
  const logo = logoUrl(org.logo_path, { version: org.updated_at });
  // Claimed means a claim was approved (claimed_by), the rule the claims flow keys on. A founding
  // partner is verified by the seed with no claimant, so its profile still offers the claim panel.
  const claimed = Boolean(org.claimed_by);
  const verifiedAt = verifiedAtOf(org);
  const verifiedDate = verifiedAt ? formatDateLong(verifiedAt) : '';

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: serializeJsonLd(organizationJsonLd(org)) }}
      />

      <PageHeader eyebrow="Directory" title={org.name}>
        <div className="flex w-full flex-col gap-space-3">
          {org.verified || org.featured ? (
            <div className="flex flex-wrap items-center gap-space-2">
              {org.verified ? (
                <Tag tone="kelp" icon="check">
                  Verified
                </Tag>
              ) : null}
              {org.featured ? (
                <>
                  <Tag tone="gold">Featured</Tag>
                  <span className="t-body-sm text-ink-muted">Featured member</span>
                </>
              ) : null}
            </div>
          ) : null}

          <ul className="t-body-sm flex flex-wrap items-center gap-x-space-4 gap-y-space-2 text-ink-muted">
            {org.city_normalized ? <li>{org.city_normalized}</li> : null}
            {org.cause_areas.length > 0 ? (
              <li className="flex flex-wrap gap-space-2">
                {org.cause_areas.map((cause) => (
                  <Tag key={cause}>{causeLabel(cause)}</Tag>
                ))}
              </li>
            ) : null}
            <li>{formatRevenueBandMeta(org.revenue_band)}</li>
            {org.ruling_year ? <li>Founded {org.ruling_year}</li> : null}
            <li>
              EIN <span className="t-code text-ink">{formatEin(org.ein)}</span>
            </li>
          </ul>
          <p className="t-caption text-ink-muted">{profileSourceCaption(org, stats.asOf)}</p>
        </div>
      </PageHeader>

      <Container className="flex flex-col gap-space-8 pb-space-8 md:pb-space-9">
        {note ? <Notice tone="gold" title={note} className="vcn-prose" /> : null}

        <section aria-labelledby="about-heading" className="flex flex-col gap-space-4">
          <h2 id="about-heading" className="t-heading-2">
            About
          </h2>
          {logo ? (
            // eslint-disable-next-line @next/next/no-img-element -- a member upload served from the public logos bucket
            <img
              src={logo}
              alt={`${org.name} logo`}
              className="h-space-9 w-auto max-w-full rounded-lg object-contain"
            />
          ) : null}
          {mission || description ? (
            <div className="vcn-prose flex flex-col gap-space-4">
              {mission ? <p className="t-body whitespace-pre-line">{mission}</p> : null}
              {description ? <Markdown>{description}</Markdown> : null}
              {filingCaption ? <p className="t-caption text-ink-muted">{filingCaption}</p> : null}
            </div>
          ) : (
            <p className="t-body text-ink-muted">This organization has not added a mission yet.</p>
          )}
          {website || donateUrl ? (
            <div className="flex flex-wrap items-center gap-space-4">
              {website ? (
                <Button
                  variant="quiet"
                  href={website}
                  target="_blank"
                  rel="noopener"
                  className="max-w-full wrap-anywhere"
                >
                  {displayUrl(website)}{' '}
                  <span className="sr-only">(website, opens in a new tab)</span>
                </Button>
              ) : null}
              {donateUrl ? (
                <Button variant="secondary" href={donateUrl} target="_blank" rel="noopener">
                  Donate <span className="sr-only">to {org.name} (opens in a new tab)</span>
                </Button>
              ) : null}
            </div>
          ) : null}
          {donateNote ? (
            <p className="t-caption text-ink-muted wrap-anywhere">{donateNote}</p>
          ) : null}
        </section>

        {news.length > 0 ? (
          <section aria-labelledby="news-heading" className="flex flex-col gap-space-4">
            <h2 id="news-heading" className="t-heading-2">
              News from {org.name}
            </h2>
            <div className="vcn-news-list">
              {news.map((item) => (
                <NewsItem key={item.id} {...newsToItemProps(item)} />
              ))}
            </div>
          </section>
        ) : null}

        {claimed ? (
          org.verified ? (
            <p className="t-body-strong">
              Verified by the organization{verifiedDate ? ` on ${verifiedDate}` : ''}
            </p>
          ) : null
        ) : (
          // vcn-prose marks running text only. On the panel it would put .vcn-prose a (the link
          // color and underline) on the Claim this profile button, pacific on navy, so the panel
          // takes the prose width and the paragraph takes vcn-prose.
          <section
            aria-labelledby="claim-heading"
            className="flex max-w-(--prose-max) flex-col items-start gap-space-3 rounded-lg bg-surface-sunken p-space-6"
          >
            <h2 id="claim-heading" className="t-heading-2">
              Is this your organization?
            </h2>
            <p className="t-body vcn-prose">
              Claim this profile to update it, post news and join the coalition.
            </p>
            <Button href={`/claim/${org.slug}`}>Claim this profile</Button>
          </section>
        )}
      </Container>
    </>
  );
}
