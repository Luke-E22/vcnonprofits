'use server';

// The RSS tab's writes (SPEC 5.11, 9): one feed per organization, a test fetch that imports
// nothing, removing the feed, and resuming a feed the hourly import paused. Request client only:
// rss_feeds_member_all limits every row to the member's own org_id.

import { revalidatePath } from 'next/cache';

import { checkFeedUrl, fetchFeed } from '@/lib/rss/fetch';
import { isFeedPaused } from '@/lib/rss/import';
import { FeedParseError, parseFeed } from '@/lib/rss/parse';

import { SAVE_FAILED_MESSAGE } from '../_lib/errors';
import { resolveActionMember, type ActionMember } from '../_lib/member';
import { FEED_SAVED_MESSAGE, importStoppedNotice } from '../_lib/rss';
import { feedUrlSchema } from '../_lib/schemas';
import {
  CHECK_FIELDS_MESSAGE,
  actionError,
  actionSuccess,
  fieldErrorsFrom,
  formValues,
  type ActionState,
  type TestFetchState,
} from '../_lib/state';
import { TEST_FETCH_LIMITED_MESSAGE, testFetchRateLimiter } from '../_lib/test-fetch-limit';
import { profileVisibility } from '../_lib/visibility';

const RSS_PATH = '/dashboard/rss';
const PREVIEW_ITEMS = 3;
/**
 * The rss_feeds column that keeps the feed server's Last-Modified for the hourly import
 * (src/app/api/cron/rss/import-feeds.ts). The feed is read with every column, so the row carries
 * it once the migration that adds it has run; before then it is neither read nor written.
 */
const LAST_MODIFIED_COLUMN = 'last_modified';

type FeedUrlResult = { ok: true; url: string } | { ok: false; state: ActionState };

/** The typed address, normalized and checked: http or https, and not a private or local host. */
function readFeedUrl(formData: FormData): FeedUrlResult {
  const values = formValues(formData);
  const parsed = feedUrlSchema.safeParse({ url: formData.get('url') });
  if (!parsed.success) {
    return {
      ok: false,
      state: actionError(CHECK_FIELDS_MESSAGE, fieldErrorsFrom(parsed.error.issues), values),
    };
  }
  const checked = checkFeedUrl(parsed.data.url);
  if (!checked.ok) {
    return {
      ok: false,
      state: actionError(CHECK_FIELDS_MESSAGE, { url: `${checked.message}.` }, values),
    };
  }
  return { ok: true, url: parsed.data.url };
}

/**
 * What to say once the feed is saved: the hourly promise only when the import will take the feed
 * (a membership in good standing and a public profile), the reason it will not otherwise, and no
 * promise either way when the membership or the profile cannot be read.
 */
async function savedMessage(member: ActionMember): Promise<string> {
  const { supabase, orgId } = member;
  const [membership, organization] = await Promise.all([
    supabase
      .from('memberships')
      .select('status, status_changed_at, featured_addon')
      .eq('org_id', orgId)
      .maybeSingle(),
    supabase.from('organizations').select('irs_status, admin_hidden').eq('id', orgId).maybeSingle(),
  ]);
  if (membership.error || organization.error || !organization.data) return 'Your feed is saved.';
  const stopped = importStoppedNotice(membership.data, profileVisibility(organization.data));
  return stopped ? `Your feed is saved. ${stopped.title}` : FEED_SAVED_MESSAGE;
}

export async function saveFeed(_previous: ActionState, formData: FormData): Promise<ActionState> {
  const values = formValues(formData);
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message, {}, values);
  const { supabase, orgId } = resolved.member;

  const read = readFeedUrl(formData);
  if (!read.ok) return read.state;
  const url = read.url;

  const { data: feeds, error: readError } = await supabase
    .from('rss_feeds')
    .select('*')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
    .limit(1);
  if (readError) return actionError(SAVE_FAILED_MESSAGE, {}, { url });
  const existing = feeds?.[0] ?? null;

  if (existing) {
    // Every save starts the feed over: no failure streak, no last status and never fetched, so a
    // paused feed resumes, the next hourly run takes it first, and the 90 day first-import window
    // applies (isFirstImport). A new address also drops the old ETag and Last-Modified, which
    // belong to the old feed's server; the same address keeps them, and dedupe on rss_guid keeps
    // stored items from coming in twice.
    const reset = { error_count: 0, last_status: null, last_fetched_at: null };
    const validators = {
      etag: null,
      ...(LAST_MODIFIED_COLUMN in existing ? { [LAST_MODIFIED_COLUMN]: null } : {}),
    };
    const update = existing.url === url ? reset : { ...reset, url, ...validators };
    const { error } = await supabase
      .from('rss_feeds')
      .update(update)
      .eq('id', existing.id)
      .eq('org_id', orgId);
    if (error) return actionError(SAVE_FAILED_MESSAGE, {}, { url });
  } else {
    const { error } = await supabase.from('rss_feeds').insert({ org_id: orgId, url });
    if (error) return actionError(SAVE_FAILED_MESSAGE, {}, { url });
  }

  revalidatePath(RSS_PATH);
  return actionSuccess(await savedMessage(resolved.member), { url });
}

/** Remove the organization's feed. Reads nothing from the form. */
export async function removeFeed(): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId } = resolved.member;
  const { error } = await supabase.from('rss_feeds').delete().eq('org_id', orgId);
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  revalidatePath(RSS_PATH);
  // Whether those stories are on News depends on the profile being public, so say only that they
  // are kept.
  return actionSuccess('Your feed is removed. Stories it already imported are kept.');
}

/** Clear the failure streak of a paused feed (isFeedPaused). Reads nothing from the form. */
export async function resumeFeed(): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const { supabase, orgId } = resolved.member;

  const { data: feeds, error: readError } = await supabase
    .from('rss_feeds')
    .select('id, last_status, error_count')
    .eq('org_id', orgId)
    .order('created_at', { ascending: true })
    .limit(1);
  if (readError) return actionError(SAVE_FAILED_MESSAGE);
  const feed = feeds?.[0];
  if (!feed) return actionError('There is no feed to resume. Add one above.');
  if (!isFeedPaused(feed)) return actionSuccess('Your feed is not paused. Nothing to resume.');

  const { error } = await supabase
    .from('rss_feeds')
    .update({ error_count: 0, last_status: null })
    .eq('id', feed.id)
    .eq('org_id', orgId);
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  revalidatePath(RSS_PATH);
  return actionSuccess('Your feed is resumed. The next hourly check tries it again.');
}

/**
 * Fetch and parse the feed at the typed address and report what is there. Writes nothing. Five a
 * minute per organization (testFetchRateLimiter); an address refused before the fetch does not
 * count, since only the fetch reaches another server.
 */
export async function testFetch(
  _previous: TestFetchState,
  formData: FormData,
): Promise<TestFetchState> {
  const values = formValues(formData);
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message, {}, values);

  const read = readFeedUrl(formData);
  if (!read.ok) return read.state;
  const url = read.url;

  if (!testFetchRateLimiter().check(resolved.member.orgId).allowed) {
    return actionError(TEST_FETCH_LIMITED_MESSAGE, {}, { url });
  }

  const result = await fetchFeed(url);
  if (result.status === 'not-modified') {
    return actionError('The feed sent no content. Try again in a minute.', {}, { url });
  }
  if (result.status === 'error') {
    return actionError(`We could not fetch the feed: ${result.message}.`, {}, { url });
  }

  try {
    const feed = parseFeed(result.body, url);
    const total = feed.items.length;
    return {
      ...actionSuccess(
        total === 0
          ? 'The feed works but has no stories yet. Nothing was imported.'
          : `The feed works. It has ${total} ${total === 1 ? 'story' : 'stories'}. Nothing was imported.`,
        { url },
      ),
      preview: {
        title: feed.title.trim() || 'Untitled feed',
        items: feed.items.slice(0, PREVIEW_ITEMS).map((item) => item.title.trim() || 'Untitled'),
        total,
      },
    };
  } catch (error) {
    const message =
      error instanceof FeedParseError
        ? 'That address did not return an RSS or Atom feed. Check that it is the feed address, not the web page.'
        : 'We could not read the feed. Check the address and try again.';
    return actionError(message, {}, { url });
  }
}
