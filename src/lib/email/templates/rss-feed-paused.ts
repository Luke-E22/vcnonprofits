import { PAUSE_AFTER_FAILURES } from '@/lib/rss/import';
import { button, composeEmail, paragraph, type EmailContent } from '../compose';

export type RssFeedPausedInput = { orgName: string; feedUrl: string; dashboardUrl: string };

/** Sent once when a feed reaches the failure limit and is paused (SPEC 9). */
export function rssFeedPaused({
  orgName,
  feedUrl,
  dashboardUrl,
}: RssFeedPausedInput): EmailContent {
  return composeEmail({
    subject: 'Your RSS feed is paused',
    blocks: [
      paragraph(
        `We could not fetch the feed for ${orgName} ${PAUSE_AFTER_FAILURES} times in a row, so imports from it are paused.`,
      ),
      paragraph(`Feed: ${feedUrl}`),
      paragraph(
        'Check that the address is right and that the feed is public, then save it again from your dashboard to start imports.',
      ),
      button('Open your dashboard', dashboardUrl),
      paragraph('Stories already imported stay on News.'),
    ],
  });
}
