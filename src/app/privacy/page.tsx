import type { Metadata } from 'next';

import { LegalDraftPage, legalContactSentence } from '@/components/home/LegalDraft';
import { site } from '@/config/site';

// noindex until Luke's final text replaces the placeholder (SPEC 13 Phase 9, 14 item 10).
// Each section states only what the code does today (SPEC 12): Donor Match results and the
// opt-in email, the claim note and evidence in the private claim-evidence bucket, the public
// profile, logo and News stories, Stripe-hosted billing, the sign-in cookie and Vercel Analytics.
export const metadata: Metadata = {
  title: 'Privacy',
  description: 'What Ventura County Nonprofits collects on this site and what it does with it.',
  robots: { index: false, follow: true },
};

export default function PrivacyPage() {
  return (
    <LegalDraftPage
      title="Privacy"
      lead="What this site collects and what it does with it."
      sections={[
        {
          id: 'what-we-collect',
          heading: 'What we collect',
          body: 'Donor Match stores your answers and your matches, and collects your email address only if you ask to have your results emailed to you. If you claim a profile, we keep the email address you sign in with, the note you write and any document you upload to verify the claim. Members publish their profile details, logo and News stories on the site, including stories imported from a feed they connect. Membership is paid through Stripe, which holds the card details; this site never receives them. The site counts page visits with Vercel Analytics.',
        },
        {
          id: 'how-we-use-it',
          heading: 'How we use it',
          body: 'A donor email address is used only to send the results that donor asked for and for nothing else. A member email address is used to sign the member in and to write about their profile, claim, membership and News feed. A claim document is kept private: only the person who uploaded it and the people who review claims can open it, and it is used only to decide the claim.',
        },
        {
          id: 'your-choices',
          heading: 'Your choices',
          body: 'You can take Donor Match without giving an email address. Your results have a page of their own at a link that is hard to guess, and anyone you share that link with can open it. Signing in sets a cookie on this site that keeps you signed in, and the site sets no third-party cross-site cookies.',
        },
        {
          id: 'contact',
          heading: 'Contact',
          body: legalContactSentence(site.contactEmail),
        },
      ]}
    />
  );
}
