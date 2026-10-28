import type { Metadata } from 'next';

import { LegalDraftPage, legalContactSentence } from '@/components/home/LegalDraft';
import { site } from '@/config/site';

// noindex until Luke's final text replaces the placeholder (SPEC 13 Phase 9, 14 item 10).
// Each section states only what the code does today (SPEC 12): Donor Match results and the
// opt-in email, the sign-in email on profiles, the claim note and evidence in the private
// claim-evidence bucket, the Featured waitlist email and cause (featured_waitlist), the public
// profile, logo, News stories and sign-ons, Stripe-hosted billing, the sign-in cookie and Vercel
// Analytics.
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
          body: 'Donor Match stores your answers and your matches, and collects your email address only if you ask to have your results emailed to you. If you sign in, we keep the email address you sign in with. If you claim a profile, we also keep the note you write and any document you upload to verify the claim. If you join the Featured waitlist, we keep the email address you give and the cause area you chose. Members publish their profile details, logo and News stories on the site, including stories imported from a feed they connect. When an organization signs a Policy Agenda position, its name and city appear on that position while its profile is public. Membership is paid through Stripe, which holds the card details; this site never receives them. The site counts page visits with Vercel Analytics.',
        },
        {
          id: 'how-we-use-it',
          heading: 'How we use it',
          body: 'A donor email address is used only to send the results that donor asked for and for nothing else. The email address you sign in with is used to sign you in and to write to you about your profile, claim, membership and News feed. A claim document is kept private: only the person who uploaded it and the people who review claims can open it, and it is used only to decide the claim.',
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
