import { describe, expect, it } from 'vitest';
import { SITE_NAME, siteUrl } from '../site-url';
import { emailColor } from '../tokens';
import {
  adminDigest,
  claimApproved,
  CLAIM_APPROVED_CLOSING,
  claimReceived,
  claimRejected,
  FEATURED_DISCLOSURE,
  membershipEnding,
  membershipWelcome,
  organizationRevoked,
  paymentFailed,
  quizResults,
  rssFeedPaused,
} from './index';
import type { EmailContent } from '../compose';

const ORG = 'Food Share of Ventura County';
const PORTAL = 'https://billing.example.org/session';

const matches = [
  {
    name: 'New West Symphony',
    city: 'Thousand Oaks',
    why: 'Arts and culture, Countywide',
    featured: true,
    profileUrl: 'https://example.org/directory/new-west-symphony',
  },
  {
    name: 'Ojai Valley Land Conservancy',
    city: 'Ojai',
    why: 'Environment, Build',
    featured: false,
    profileUrl: 'https://example.org/directory/ovlc',
  },
];

const samples: Record<string, EmailContent> = {
  claimReceived: claimReceived({ orgName: ORG, name: 'Dana' }),
  claimApproved: claimApproved({ orgName: ORG, joinUrl: 'https://example.org/join' }),
  claimRejected: claimRejected({
    orgName: ORG,
    note: 'The letter names a different organization.',
  }),
  membershipWelcome: membershipWelcome({
    orgName: ORG,
    tier: 'quarterly',
    postsPerYear: 4,
    dashboardUrl: 'https://example.org/dashboard',
  }),
  paymentFailed: paymentFailed({ orgName: ORG, portalUrl: PORTAL }),
  membershipEnding: membershipEnding({
    orgName: ORG,
    endsOn: new Date('2026-10-24T12:00:00Z'),
    portalUrl: PORTAL,
  }),
  quizResults: quizResults({ resultsUrl: 'https://example.org/match/results/abc', matches }),
  adminDigest: adminDigest({
    newClaims: [
      {
        orgName: ORG,
        method: 'document',
        submittedOn: new Date('2026-10-20T12:00:00Z'),
        reviewUrl: 'https://example.org/admin/claims/1',
      },
    ],
    imports: [
      {
        orgName: 'Startup Ventura',
        feedUrl: 'https://example.org/feed.xml',
        itemsImported: 3,
        status: 'ok',
      },
    ],
    weekOf: new Date('2026-10-19T12:00:00Z'),
  }),
  rssFeedPaused: rssFeedPaused({
    orgName: ORG,
    feedUrl: 'https://example.org/feed.xml',
    dashboardUrl: 'https://example.org/dashboard',
  }),
  organizationRevoked: organizationRevoked({ orgName: ORG }),
};

const PROPER_NOUNS = new Set([
  ...ORG.split(' '),
  'Ventura',
  'County',
  'Nonprofits',
  'Donor',
  'Match',
  'News',
  'Directory',
  'Policy',
  'Agenda',
  'Featured',
  'RSS',
  'IRS',
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]);

const BANNED_WORDS =
  /\b(users?|non-profits?|npo|empower|unlock|amazing|ecosystem|game-changing)\b/i;

function htmlWithoutDoctype(html: string): string {
  return html.replace(/^<!doctype html>\n/i, '');
}

describe('every template', () => {
  for (const [name, email] of Object.entries(samples)) {
    describe(name, () => {
      it('has no em dash and no exclamation mark', () => {
        expect(email.subject).not.toContain('\u2014');
        expect(email.text).not.toContain('\u2014');
        expect(email.html).not.toContain('\u2014');
        expect(email.subject).not.toContain('!');
        expect(email.text).not.toContain('!');
        expect(htmlWithoutDoctype(email.html)).not.toContain('!');
      });

      it('has a sentence case subject that starts with a capital', () => {
        expect(email.subject).toMatch(/^[A-Z]/);
        const capitalized = email.subject
          .split(/\s+/)
          .slice(1)
          .map((word) => word.replace(/[^A-Za-z]/g, ''))
          .filter((word) => /^[A-Z]/.test(word));
        for (const word of capitalized)
          expect(PROPER_NOUNS.has(word), `"${word}" in "${email.subject}"`).toBe(true);
      });

      it('stays in voice', () => {
        expect(email.text).not.toMatch(BANNED_WORDS);
        expect(email.subject).not.toMatch(BANNED_WORDS);
      });

      it('signs off with the site name and URL in text and HTML', () => {
        expect(email.text.endsWith(`${SITE_NAME}\n${siteUrl()}`)).toBe(true);
        expect(email.html).toContain(siteUrl());
        expect(email.html).toContain(`<title>${email.subject}</title>`);
      });

      it('keeps the text version free of HTML', () => {
        expect(email.text).not.toMatch(/<[a-z]+[\s>]/i);
      });
    });
  }
});

describe('claimApproved', () => {
  it('ends with the sentence from SPEC 5.10 before the sign-off', () => {
    const { text, html } = samples.claimApproved;
    expect(text.endsWith(`${CLAIM_APPROVED_CLOSING}\n\n${SITE_NAME}\n${siteUrl()}`)).toBe(true);
    expect(html).toContain(CLAIM_APPROVED_CLOSING);
    expect(text).toContain('https://example.org/join');
  });
});

describe('claimRejected', () => {
  it('includes the reviewer note only when there is one', () => {
    expect(samples.claimRejected.text).toContain(
      'Note from the reviewer: The letter names a different organization.',
    );
    expect(claimRejected({ orgName: ORG, note: '  ' }).text).not.toContain(
      'Note from the reviewer',
    );
    expect(claimRejected({ orgName: ORG }).text).not.toContain('Note from the reviewer');
  });
});

describe('claimReceived', () => {
  it('greets by name when there is one', () => {
    expect(samples.claimReceived.text.startsWith('Hi Dana,')).toBe(true);
    expect(claimReceived({ orgName: ORG, name: '' }).text.startsWith('Hello,')).toBe(true);
  });
});

describe('membershipWelcome', () => {
  it('names the plan and the posting quota, or the founding terms', () => {
    expect(samples.membershipWelcome.text).toContain('quarterly plan, with 4 posts a year');
    const founding = membershipWelcome({
      orgName: 'Startup Ventura',
      tier: 'founding',
      postsPerYear: null,
      dashboardUrl: 'https://example.org/dashboard',
    });
    expect(founding.text).toContain('founding partner');
    expect(founding.text).not.toContain('posts a year');
  });
});

describe('membershipEnding', () => {
  it('writes the date in running text form and accepts a preformatted string', () => {
    expect(samples.membershipEnding.subject).toBe('Your membership ends on October 24, 2026');
    expect(
      membershipEnding({ orgName: ORG, endsOn: 'November 1, 2026', portalUrl: PORTAL }).text,
    ).toContain('ends on November 1, 2026');
  });
});

describe('paymentFailed', () => {
  it('links to the billing portal and keeps the 14 day grace period from SPEC 8.2', () => {
    expect(samples.paymentFailed.text).toContain(PORTAL);
    expect(samples.paymentFailed.text).toContain('14 days');
  });
});

describe('quizResults', () => {
  const organic = quizResults({
    resultsUrl: 'https://example.org/match/results/abc',
    matches: matches.map((match) => ({ ...match, featured: false })),
  });

  it('labels a featured match with the gold Featured tag in text and HTML', () => {
    const { text, html } = samples.quizResults;
    expect(text).toContain('Thousand Oaks, Featured');
    expect(text).toContain('Why this matched: Arts and culture, Countywide');
    expect(html).toContain('https://example.org/directory/new-west-symphony');
    expect(html).toContain(`color:${emailColor('gold')}`);
    expect(html).toContain(`background:${emailColor('gold-soft')}`);
    expect(html).toContain('>Featured</span>');
    expect(organic.text).not.toContain(', Featured');
    expect(organic.html).not.toContain(`color:${emailColor('gold')}`);
  });

  it('carries the disclosure line whether or not a match is featured (SPEC 5.3)', () => {
    expect(samples.quizResults.text).toContain(FEATURED_DISCLOSURE);
    expect(samples.quizResults.html).toContain(FEATURED_DISCLOSURE);
    expect(organic.text).toContain(FEATURED_DISCLOSURE);
    expect(organic.html).toContain(FEATURED_DISCLOSURE);
  });
});

describe('adminDigest', () => {
  it('lists claims and imports with counts', () => {
    const { subject, text } = samples.adminDigest;
    expect(subject).toBe('Weekly digest for the week of October 19, 2026');
    expect(text).toContain('Document upload');
    expect(text).toContain('Submitted October 20, 2026');
    expect(text).toContain('3 items from 1 feed.');
    expect(text).toContain('3 items imported');
  });

  it('says where each claim stands when the status is given', () => {
    const { text } = adminDigest({
      newClaims: [
        { orgName: ORG, method: 'document', status: 'pending' },
        { orgName: 'Startup Ventura', method: 'email_domain', status: 'approved' },
      ],
      imports: [],
      weekOf: 'October 19, 2026',
    });
    expect(text).toContain('Waiting for review');
    expect(text).toContain('Approved');
    expect(samples.adminDigest.text).not.toContain('Waiting for review');
  });

  it('says so when there is nothing to report', () => {
    const empty = adminDigest({ newClaims: [], imports: [], weekOf: 'October 19, 2026' });
    expect(empty.text).toContain('No new claims this week.');
    expect(empty.text).toContain('No feeds were imported this week.');
  });
});

describe('rssFeedPaused', () => {
  it('names the feed, the failure count and the dashboard', () => {
    const { text } = samples.rssFeedPaused;
    expect(text).toContain('Feed: https://example.org/feed.xml');
    expect(text).toContain('10 times in a row');
    expect(text).toContain('https://example.org/dashboard');
  });
});

describe('organizationRevoked', () => {
  it('states the IRS data fact and that nothing was deleted, without a legal conclusion', () => {
    const { text } = samples.organizationRevoked;
    expect(text).toContain('no longer lists Food Share of Ventura County as active');
    expect(text).toContain('Nothing was deleted');
    expect(text.toLowerCase()).not.toContain('revoked');
  });
});
