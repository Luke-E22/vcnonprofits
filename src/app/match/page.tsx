import type { Metadata } from 'next';

import { Quiz } from '@/components/match';

export const metadata: Metadata = {
  title: 'Donor Match',
  description:
    'Answer one short question at a time and see the Ventura County nonprofits that fit what you care about. No account needed.',
};

// The quiz is one 560px column on surface-sunken (BRAND.md, Spacing and layout). The page's one
// h1 names the pillar above the questions; each question is an h2 in heading-1 type. Quiz draws
// its own surface-raised container, so its pacific Back button never sits on the sunken band.
export default function MatchPage() {
  return (
    <div className="bg-surface-sunken">
      <div className="vcn-container">
        <div className="mx-auto flex w-full max-w-[560px] flex-col gap-space-5 py-space-8 md:py-space-9">
          <div className="flex flex-col gap-space-1">
            <h1 className="t-label text-ink-muted">Donor Match</h1>
            <p className="t-body-sm text-ink-muted">No account needed.</p>
          </div>
          <Quiz />
        </div>
      </div>
    </div>
  );
}
