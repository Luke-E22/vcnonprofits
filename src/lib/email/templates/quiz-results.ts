import {
  button,
  caption,
  composeEmail,
  entries,
  paragraph,
  type EmailContent,
  type EmailEntry,
  type EmailTag,
} from '../compose';

export type QuizResultMatch = {
  name: string;
  city: string;
  /** The "Why this matched" line, already in plain words. */
  why: string;
  featured: boolean;
  profileUrl: string;
};

export type QuizResultsInput = { resultsUrl: string; matches: QuizResultMatch[] };

/** The disclosure SPEC 5.3 requires under every set of results. It is not optional. */
export const FEATURED_DISCLOSURE =
  'Featured organizations are coalition members that support Ventura County Nonprofits. Every result also had to match your answers.';

/** The gold Featured Tag, the only label a paid placement ever carries (CLAUDE.md). */
const FEATURED_TAG: EmailTag = { label: 'Featured', color: 'gold' };

function entryFor(match: QuizResultMatch): EmailEntry {
  return {
    title: match.name,
    href: match.profileUrl,
    lines: [match.city, `Why this matched: ${match.why}`],
    ...(match.featured ? { tag: FEATURED_TAG } : {}),
  };
}

/**
 * Sent only when a donor opts in on the last quiz screen (SPEC 5.2). The email is the results
 * page in another form, so the disclosure line goes out with every send, featured match or not.
 */
export function quizResults({ resultsUrl, matches }: QuizResultsInput): EmailContent {
  return composeEmail({
    subject: 'Your Donor Match results',
    blocks: [
      paragraph('Here are the organizations that fit what you told us.'),
      entries(matches.map(entryFor)),
      caption(FEATURED_DISCLOSURE),
      button('See your results', resultsUrl),
      paragraph('You asked for these by email. We do not use your address for anything else.'),
    ],
  });
}
