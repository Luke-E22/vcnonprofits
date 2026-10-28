import { button, composeEmail, paragraph, type EmailContent } from '../compose';

export type MembershipTier = 'quarterly' | 'monthly' | 'weekly' | 'founding';

export type MembershipWelcomeInput = {
  orgName: string;
  tier: MembershipTier;
  /** Posts per membership year; null for founding partners (SPEC 4 memberships). */
  postsPerYear: number | null;
  dashboardUrl: string;
};

function planSentence(tier: MembershipTier, postsPerYear: number | null): string {
  if (tier === 'founding' || postsPerYear === null) {
    return 'As a founding partner you can post to News as often as you like, and your profile is Featured in Donor Match.';
  }
  return `You are on the ${tier} plan, with ${postsPerYear} posts a year to News.`;
}

/** Sent after checkout completes (SPEC 8.2). */
export function membershipWelcome({
  orgName,
  tier,
  postsPerYear,
  dashboardUrl,
}: MembershipWelcomeInput): EmailContent {
  return composeEmail({
    subject: 'Welcome to Ventura County Nonprofits',
    blocks: [
      paragraph(`${orgName} is now a member of the coalition.`),
      paragraph(planSentence(tier, postsPerYear)),
      paragraph(
        'From your dashboard you can update your profile, post news, connect an RSS feed and sign on to the Policy Agenda.',
      ),
      button('Open your dashboard', dashboardUrl),
    ],
  });
}
