import type { Metadata } from 'next';
import Link from 'next/link';

import { ActionButton } from '@/components/dashboard/ActionButton';
import { DashboardUnavailable } from '@/components/dashboard/DashboardUnavailable';
import { RssFeedForm } from '@/components/dashboard/RssFeedForm';
import { Notice } from '@/components/form';
import { PAUSE_AFTER_FAILURES, isFeedPaused } from '@/lib/rss/import';

import { loadMemberPage } from '../_lib/member';
import { formatDateTimeCard } from '../_lib/news';
import { FEED_COLUMNS, feedStatusText, importStoppedNotice, type FeedRow } from '../_lib/rss';
import { profileVisibility } from '../_lib/visibility';
import { removeFeed, resumeFeed, saveFeed, testFetch } from './actions';

export const metadata: Metadata = {
  title: 'Your RSS feed',
  description:
    'Connect your RSS or Atom feed so new stories reach the Ventura County Nonprofits News feed every hour.',
  robots: { index: false, follow: false },
};

export default async function DashboardRssPage() {
  const page = await loadMemberPage('/dashboard/rss');
  if (page.kind !== 'ready') return <DashboardUnavailable reason={page.kind} />;
  const { supabase, orgId, organization } = page;

  const [{ data, error }, membershipResult] = await Promise.all([
    supabase
      .from('rss_feeds')
      .select(FEED_COLUMNS)
      .eq('org_id', orgId)
      .order('created_at', { ascending: true })
      .limit(1),
    supabase
      .from('memberships')
      .select('status, status_changed_at, featured_addon')
      .eq('org_id', orgId)
      .maybeSingle(),
  ]);
  const feed = ((data ?? [])[0] ?? null) as FeedRow | null;
  const paused = feed ? isFeedPaused(feed) : false;
  // The hourly import skips the feed without a membership in good standing or a public profile.
  // When the membership cannot be read, say so rather than guess either way.
  const stopped = membershipResult.error
    ? null
    : importStoppedNotice(membershipResult.data, profileVisibility(organization));
  const importing = !stopped;

  return (
    <div className="flex flex-col gap-space-8">
      <section aria-labelledby="feed-heading" className="flex flex-col gap-space-5">
        <div className="flex flex-col gap-space-2">
          <h2 id="feed-heading" className="t-heading-2 text-ink">
            Your RSS feed
          </h2>
          <p className="t-body vcn-prose text-ink">
            If your website publishes a feed, paste its address here. While your membership is in
            good standing, we check it every hour and add new stories to News, linked to your site.
            One feed per organization.
          </p>
          <p className="t-caption text-ink-muted">
            Imported stories do not count against your posts for the year.
          </p>
        </div>
        {error ? (
          <Notice tone="alert" title="We could not load your feed. Reload the page in a minute." />
        ) : null}
        {membershipResult.error ? (
          <Notice
            tone="alert"
            title="We could not check your membership, so we cannot say whether imports are running. Reload the page in a minute."
          />
        ) : null}
        {stopped ? (
          <Notice tone="gold" title={stopped.title}>
            <p>
              {stopped.body}
              {stopped.aboutMembership ? (
                <>
                  {' '}
                  <Link href="/dashboard/membership">Go to Membership</Link>
                </>
              ) : null}
            </p>
          </Notice>
        ) : null}
        {paused ? (
          <Notice tone="gold" title="Imports from your feed are paused.">
            <p>
              The feed failed {PAUSE_AFTER_FAILURES} checks in a row. Fix the feed or its address,
              then resume.
            </p>
            <div className="mt-space-3">
              <ActionButton
                action={resumeFeed}
                label="Resume"
                pendingLabel="Resuming"
                variant="secondary"
                showSuccess
              />
            </div>
          </Notice>
        ) : null}
        <RssFeedForm saveAction={saveFeed} testAction={testFetch} currentUrl={feed?.url ?? null} />
      </section>

      {feed ? (
        <section aria-labelledby="import-heading" className="flex flex-col gap-space-4">
          <h2 id="import-heading" className="t-heading-2 text-ink">
            Last import
          </h2>
          <dl className="grid gap-x-space-6 gap-y-space-3 sm:grid-cols-[max-content_1fr]">
            <dt className="t-label text-ink-muted sm:pt-space-1">Feed address</dt>
            <dd className="t-code break-all text-ink">{feed.url}</dd>
            <dt className="t-label text-ink-muted sm:pt-space-1">Last checked</dt>
            <dd className="t-body text-ink">
              {feed.last_fetched_at ? formatDateTimeCard(feed.last_fetched_at) : 'Not yet'}
            </dd>
            <dt className="t-label text-ink-muted sm:pt-space-1">Status</dt>
            <dd className="t-body text-ink">{feedStatusText(feed, importing)}</dd>
          </dl>
          <ActionButton
            action={removeFeed}
            label="Remove feed"
            pendingLabel="Removing"
            showSuccess
          />
        </section>
      ) : null}
    </div>
  );
}
