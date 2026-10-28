import type { Metadata } from 'next';

import { LegalDraftPage, legalContactSentence } from '@/components/home/LegalDraft';
import { site } from '@/config/site';

// noindex until Luke's final text replaces the placeholder (SPEC 13 Phase 9, 14 item 10).
export const metadata: Metadata = {
  title: 'Terms',
  description: 'The terms for using the Ventura County Nonprofits site.',
  robots: { index: false, follow: true },
};

export default function TermsPage() {
  return (
    <LegalDraftPage
      title="Terms"
      lead="The terms for using this site."
      sections={[
        {
          id: 'what-the-site-does',
          heading: 'What the site does',
          // Not "the county's nonprofits": the Directory holds what the IRS import kept. Not "links
          // to each organization's own pages": an IRS-seeded profile has no website or donate page
          // until the organization adds one, and the profile links out only when it has them.
          body: "The site lists nonprofits across Ventura County, drawn from public IRS records, and links to an organization's own website and donate page when its profile has them. It never processes donations.",
        },
        // [CONFIRM entity type, SPEC 12 and SPEC 14 item 7]: what the site may say about
        // membership fees and lobbying depends on the entity type, so both sections stay unwritten
        // and make no deductibility or tax status claim until it is settled.
        { id: 'membership-fees', heading: 'Membership fees', pending: true },
        { id: 'lobbying', heading: 'Lobbying', pending: true },
        { id: 'contact', heading: 'Contact', body: legalContactSentence(site.contactEmail) },
      ]}
    />
  );
}
