import type { Metadata } from 'next';

import { LatestNews, MemberStrip, PolicyTeaser, SectorStats, sectorStats } from '@/components/home';
import { Container, NavyBand } from '@/components/site';
import { Button } from '@/components/ui';
import { site } from '@/config/site';
import { data, isPreviewMode } from '@/lib/data';

// The layout's defaults, stated here so the home page keeps them whatever the template becomes.
export const metadata: Metadata = {
  title: { absolute: site.name },
  description: site.tagline,
};

/** How many stories the home page shows (SPEC 5.1: three latest). */
const LATEST_NEWS_COUNT = 3;

export default async function Home() {
  const [stats, latest, positions] = await Promise.all([
    data.getStats(),
    data.listLatestNews(LATEST_NEWS_COUNT),
    // Newest first. Preview mode reads the draft first position so the teaser can be checked;
    // it carries the Draft Tag. The public read never returns a draft.
    data.listPolicyPositions({ includeDrafts: isPreviewMode() }),
  ]);

  return (
    <>
      <NavyBand gradient="hero">
        <Container className="py-space-8 md:py-space-10">
          <h1 className="t-display-xl max-w-3xl">
            One voice for every nonprofit in Ventura County.
          </h1>
          {/* Says what each pillar is without claiming that every county nonprofit is listed or
              signed on: the Directory holds what the IRS import kept, and a position counts only
              the organizations that signed it. */}
          <p className="t-lead mt-space-5 max-w-2xl text-on-navy-muted">
            A Policy Agenda that organizations sign, a Directory of nonprofits across the county
            drawn from public IRS records, a News feed of what members publish, and Donor Match for
            the people who give.
          </p>
          <div className="mt-space-6 flex flex-wrap gap-space-3">
            <Button href="/match" size="lg" icon="arrow">
              Take the quiz
            </Button>
            <Button href="/directory" variant="secondary" size="lg">
              Browse the directory
            </Button>
          </div>
          {/* Generated at seed time with their sources (SPEC 5.1, 7.5). A figure without a value
              or a source is left out, so the band shows two Stats rather than a placeholder. */}
          <SectorStats stats={sectorStats(stats)} className="mt-space-8" />
        </Container>
      </NavyBand>

      {/* The data layer returns at most the limit, published and due, without moderated stories
          or stories from a hidden organization; nothing is filtered again here. */}
      <LatestNews items={latest} />
      <PolicyTeaser position={positions[0] ?? null} />
      <MemberStrip />
    </>
  );
}
