import type { Metadata } from 'next';
import Link from 'next/link';

import { ActionButton } from '@/components/dashboard/ActionButton';
import { DashboardUnavailable } from '@/components/dashboard/DashboardUnavailable';
import { NewsComposeForm } from '@/components/dashboard/NewsComposeForm';
import { Notice } from '@/components/form';
import { Tag } from '@/components/ui';
import { causeLabel } from '@/data/cause-areas';
import { formatDateCard } from '@/lib/data/format';
import { postingAllowed } from '@/lib/stripe/featured';

import { loadMemberPage } from '../_lib/member';
import { MEMBERSHIP_COLUMNS, type MembershipRow } from '../_lib/membership';
import {
  MODERATED_STATUS,
  formatDateTimeCard,
  newsStatusLabel,
  quotaStatus,
  toDateTimeLocal,
  type NewsListStatus,
} from '../_lib/news';
import { MEMBER_NEWS_CATEGORIES } from '../_lib/schemas';
import { hiddenProfileReason, profileVisibility } from '../_lib/visibility';
import { composeNews, deleteDraft, publishDraft, setNewsStatus } from './actions';

export const metadata: Metadata = {
  title: 'Your news',
  description:
    'Post stories to the Ventura County Nonprofits News feed, schedule them and manage what you have posted.',
  robots: { index: false, follow: false },
};

/** The member's own stories, newest first. Imported stories are listed apart, so an hourly feed
 * never pushes the stories you can hide or delete off this list. */
const STORY_LIMIT = 100;
const IMPORT_LIMIT = 25;

const LIST_COLUMNS =
  'id, slug, headline, status, source, external, url, published_at, created_at, moderated';

type ListedItem = {
  id: string;
  slug: string | null;
  headline: string;
  status: string;
  source: string;
  external: boolean;
  url: string | null;
  published_at: string | null;
  created_at: string;
  /** Set by an admin: the story is hidden by the coalition and the member cannot change it. */
  moderated: boolean | null;
};

// Pacific is the interactive color (BRAND.md), so a status label never wears it.
const STATUS_TONES: Record<NewsListStatus, 'kelp' | 'neutral'> = {
  Published: 'kelp',
  Scheduled: 'neutral',
  Draft: 'neutral',
  Hidden: 'neutral',
  [MODERATED_STATUS]: 'neutral',
};

/** Said beside the disabled compose button when the gold notice above already gives the reason. */
const CLOSED_SEE_NOTICE = 'Posting is closed, as the notice above explains.';

/**
 * Why posting is closed, for the gold notice. While the profile is hidden, the hidden profile
 * notice beside it says the stories are off News, so this one does not say they stay on it.
 */
function postingClosedNotice(
  membership: MembershipRow | null,
  profileHidden: boolean,
): { title: string; body: string } {
  const kept = profileHidden ? '' : 'Your stories stay on News. ';
  if (!membership) {
    return {
      title: 'Posting to News needs a membership.',
      body: 'Join the coalition from the Membership tab to post stories and connect an RSS feed.',
    };
  }
  if (membership.status === 'canceled') {
    return {
      title: 'Your membership has ended, so posting is closed.',
      body: `${kept}Join again from the Membership tab to post new ones.`,
    };
  }
  return {
    title: 'Posting is paused because your last payment failed more than 14 days ago.',
    body: `${kept}Update your card from the Membership tab and posting opens again.`,
  };
}

function itemDate(item: ListedItem, status: NewsListStatus): string {
  if (status === 'Scheduled') return `Publishes ${formatDateTimeCard(item.published_at)}`;
  if (status === 'Draft' || (status === MODERATED_STATUS && item.status === 'draft')) {
    return `Started ${formatDateCard(item.created_at)}`;
  }
  return formatDateCard(item.published_at ?? item.created_at);
}

function StoryTitle({
  item,
  href,
  external,
}: {
  item: ListedItem;
  href: string | null;
  external: boolean;
}) {
  return (
    <p className="t-body-strong text-ink">
      {href ? (
        <a
          href={href}
          className="text-ink underline-offset-4 hover:text-pacific hover:underline"
          {...(external ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        >
          {item.headline}
          {/* Say the story opens elsewhere, as NewsItem and Markdown do. The space sits outside
              the hidden text, as on the profile's website link, so every name computation keeps it. */}
          {external ? (
            <>
              {' '}
              <span className="sr-only">(opens in a new tab)</span>
            </>
          ) : null}
        </a>
      ) : (
        item.headline
      )}
    </p>
  );
}

/**
 * The buttons for one of the member's own stories. A story the coalition hid has none: the
 * policies refuse every member write to it, so nothing is offered that would fail.
 */
function StoryActions({ item, status }: { item: ListedItem; status: NewsListStatus }) {
  if (status === MODERATED_STATUS) return null;
  if (status === 'Hidden') {
    return (
      <div className="flex flex-wrap gap-space-2 md:justify-end">
        <ActionButton
          action={setNewsStatus}
          fields={{ id: item.id, status: 'published' }}
          label="Unhide"
          pendingLabel="Saving"
          context={item.headline}
        />
      </div>
    );
  }
  if (status === 'Draft') {
    return (
      <div className="flex flex-wrap gap-space-2 md:justify-end">
        <ActionButton
          action={publishDraft}
          fields={{ id: item.id }}
          label="Publish now"
          pendingLabel="Publishing"
          context={item.headline}
          variant="secondary"
        />
        <ActionButton
          action={deleteDraft}
          fields={{ id: item.id }}
          label="Delete"
          pendingLabel="Deleting"
          context={item.headline}
        />
      </div>
    );
  }
  return (
    <div className="flex flex-wrap gap-space-2 md:justify-end">
      <ActionButton
        action={setNewsStatus}
        fields={{ id: item.id, status: 'hidden' }}
        label="Hide"
        pendingLabel="Saving"
        context={item.headline}
      />
    </div>
  );
}

function limitNote(shown: number, limit: number): string | null {
  return shown >= limit ? `Showing the latest ${limit}.` : null;
}

export default async function DashboardNewsPage() {
  const page = await loadMemberPage('/dashboard/news');
  if (page.kind !== 'ready') return <DashboardUnavailable reason={page.kind} />;
  const { supabase, orgId, organization } = page;
  const now = new Date();

  const [membershipResult, quotaResult, storiesResult, importsResult] = await Promise.all([
    supabase.from('memberships').select(MEMBERSHIP_COLUMNS).eq('org_id', orgId).maybeSingle(),
    supabase.rpc('news_quota_used', { org_id: orgId }),
    supabase
      .from('news_items')
      .select(LIST_COLUMNS)
      .eq('org_id', orgId)
      .eq('source', 'member')
      .order('created_at', { ascending: false })
      .limit(STORY_LIMIT),
    supabase
      .from('news_items')
      .select(LIST_COLUMNS)
      .eq('org_id', orgId)
      .eq('source', 'rss')
      .order('created_at', { ascending: false })
      .limit(IMPORT_LIMIT),
  ]);
  const membershipUnknown = Boolean(membershipResult.error);
  const membership = (membershipResult.data ?? null) as MembershipRow | null;
  const stories = (storiesResult.data ?? []) as ListedItem[];
  const imports = (importsResult.data ?? []) as ListedItem[];
  const used = !quotaResult.error && typeof quotaResult.data === 'number' ? quotaResult.data : null;

  // A membership that could not be read is not "no membership": the form stays open, the action
  // reads it again, and the database decides.
  const allowed = membershipUnknown || postingAllowed(membership, now);
  // While the profile is hidden, News leaves out every story of the organization, so the list
  // links nowhere public and a notice says why.
  const hiddenReason = hiddenProfileReason(profileVisibility(organization));
  const quota = membership ? quotaStatus(used, membership.posts_per_year) : null;
  const notice = allowed ? null : postingClosedNotice(membership, hiddenReason !== null);
  const disabledMessage = notice ? CLOSED_SEE_NOTICE : quota?.reached ? quota.blockedMessage : null;
  const firstCause = organization.cause_areas?.[0];
  const defaultCategory = firstCause ? causeLabel(firstCause) : null;

  return (
    <div className="flex flex-col gap-space-9">
      <section aria-labelledby="compose-heading" className="flex flex-col gap-space-5">
        <div className="flex flex-col gap-space-2">
          <h2 id="compose-heading" className="t-heading-2 text-ink">
            Post a story
          </h2>
          {quota ? <p className="t-body-strong text-ink">{quota.line}</p> : null}
          <p className="t-caption text-ink-muted">
            Stories imported from your RSS feed do not count against your posts.
          </p>
        </div>
        {membershipUnknown ? (
          <Notice
            tone="alert"
            title="We could not check your membership or your posts for the year. Reload the page in a minute."
          />
        ) : null}
        {notice ? (
          <Notice tone="gold" title={notice.title}>
            <p>
              {notice.body} <Link href="/dashboard/membership">Go to Membership</Link>
            </p>
          </Notice>
        ) : null}
        {hiddenReason ? (
          <Notice tone="gold" title="Your stories are off News while your profile is hidden.">
            <p>
              {hiddenReason} Stories you post or import are kept and appear on News when the profile
              is public again.
            </p>
          </Notice>
        ) : null}
        {quota?.reached && allowed ? (
          <p className="t-body-sm text-ink-muted">
            Plans with more posts are in <Link href="/dashboard/membership">Membership</Link>.
          </p>
        ) : null}
        <NewsComposeForm
          action={composeNews}
          categories={MEMBER_NEWS_CATEGORIES}
          defaultCategory={defaultCategory}
          minScheduleAt={toDateTimeLocal(now)}
          disabledMessage={disabledMessage}
        />
      </section>

      <section aria-labelledby="stories-heading" className="flex flex-col gap-space-4">
        <div className="flex flex-col gap-space-2">
          <h2 id="stories-heading" className="t-heading-2 text-ink">
            Your stories
          </h2>
          <p className="t-caption text-ink-muted">
            Hide takes a story off News and Unhide puts it back. A story the coalition has hidden
            stays off News and cannot be changed or deleted here.
          </p>
        </div>
        {storiesResult.error ? (
          <Notice
            tone="alert"
            title="We could not load your stories. Reload the page in a minute."
          />
        ) : stories.length === 0 ? (
          <p className="t-body text-ink-muted">Nothing yet. Stories you post appear here.</p>
        ) : (
          <>
            <ul className="flex flex-col border-t border-line">
              {stories.map((item) => {
                const status = newsStatusLabel(item, now);
                const href =
                  status === 'Published' && item.slug && !hiddenReason
                    ? `/news/${item.slug}`
                    : null;
                return (
                  <li
                    key={item.id}
                    className="flex flex-col gap-space-3 border-b border-line py-space-4 md:flex-row md:items-start md:justify-between"
                  >
                    <div className="flex min-w-0 flex-col gap-space-2">
                      <StoryTitle item={item} href={href} external={false} />
                      <div className="flex flex-wrap items-center gap-space-2">
                        <Tag tone={STATUS_TONES[status]}>{status}</Tag>
                        <span className="t-body-sm text-ink-muted">{itemDate(item, status)}</span>
                      </div>
                    </div>
                    <StoryActions item={item} status={status} />
                  </li>
                );
              })}
            </ul>
            {limitNote(stories.length, STORY_LIMIT) ? (
              <p className="t-body-sm text-ink-muted">{limitNote(stories.length, STORY_LIMIT)}</p>
            ) : null}
          </>
        )}
      </section>

      {importsResult.error || imports.length > 0 ? (
        <section aria-labelledby="imports-heading" className="flex flex-col gap-space-4">
          <div className="flex flex-col gap-space-2">
            <h2 id="imports-heading" className="t-heading-2 text-ink">
              Imported from your RSS feed
            </h2>
            <p className="t-caption text-ink-muted">
              Each one links to the story on your own site.
            </p>
          </div>
          {importsResult.error ? (
            <Notice
              tone="alert"
              title="We could not load your imported stories. Reload the page in a minute."
            />
          ) : (
            <>
              <ul className="flex flex-col border-t border-line">
                {imports.map((item) => {
                  const status = newsStatusLabel(item, now);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-col gap-space-2 border-b border-line py-space-4"
                    >
                      <StoryTitle item={item} href={item.url} external />
                      <div className="flex flex-wrap items-center gap-space-2">
                        <Tag tone={STATUS_TONES[status]}>{status}</Tag>
                        <span className="t-body-sm text-ink-muted">{itemDate(item, status)}</span>
                      </div>
                    </li>
                  );
                })}
              </ul>
              {limitNote(imports.length, IMPORT_LIMIT) ? (
                <p className="t-body-sm text-ink-muted">
                  {limitNote(imports.length, IMPORT_LIMIT)}
                </p>
              ) : null}
            </>
          )}
        </section>
      ) : null}
    </div>
  );
}
