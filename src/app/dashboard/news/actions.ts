'use server';

// The News tab's writes (SPEC 5.11, 9): compose a story (now, scheduled or as a draft), publish a
// draft, hide or unhide a story, delete a draft. Request client only: the news_items policies
// require the member's own org_id, source 'member' and a membership in good standing, keep every
// write away from a story an admin moderated (news_items.moderated), and the
// news_items_guard_member_quota trigger enforces posts_per_year. The checks here only turn those
// refusals into plain sentences before the round trip; every write also filters on
// moderated = false, so a moderated story is reported as not found rather than changed.

import { revalidatePath } from 'next/cache';

import { excerptFromMarkdown } from '@/lib/news/excerpt';
import { newsSlug } from '@/lib/news/slug';
import { postingAllowed } from '@/lib/stripe/featured';

import {
  SAVE_FAILED_MESSAGE,
  isMissingMembershipError,
  isPermissionError,
  isQuotaError,
  isUniqueViolation,
  type DatabaseError,
} from '../_lib/errors';
import { resolveActionMember, type ActionMember } from '../_lib/member';
import {
  EMPTY_EXCERPT_MESSAGE,
  POSTING_PAUSED_MESSAGE,
  QUOTA_USED_MESSAGE,
  formatDateTimeCard,
  quotaReachedMessage,
  resolvePublishTime,
} from '../_lib/news';
import {
  newsComposeFormInput,
  newsComposeSchema,
  newsItemIdSchema,
  newsStatusSchema,
} from '../_lib/schemas';
import {
  CHECK_FIELDS_MESSAGE,
  actionError,
  actionSuccess,
  fieldErrorsFrom,
  formValues,
  type ActionState,
} from '../_lib/state';

const NEWS_PATH = '/dashboard/news';

/** Nothing matched: the story is gone, its status changed, or the coalition has hidden it. */
const STORY_NOT_CHANGED_MESSAGE =
  'That story could not be changed. Reload the page to see where it stands.';

/** limit is posts_per_year when it was read, for the quota sentence if the trigger refuses. */
type PostingCheck = { ok: true; limit: number | null } | { ok: false; message: string };

/** The same standing and quota rules the database applies, read first for a clearer answer. */
async function checkPosting(
  member: ActionMember,
  countsAgainstQuota: boolean,
): Promise<PostingCheck> {
  const { supabase, orgId } = member;
  const { data: membership, error } = await supabase
    .from('memberships')
    .select('status, status_changed_at, featured_addon, posts_per_year')
    .eq('org_id', orgId)
    .maybeSingle();
  if (error) return { ok: false, message: SAVE_FAILED_MESSAGE };
  if (!postingAllowed(membership)) return { ok: false, message: POSTING_PAUSED_MESSAGE };
  const limit = membership?.posts_per_year ?? null;
  if (!countsAgainstQuota || limit === null) return { ok: true, limit };
  const { data: used, error: quotaError } = await supabase.rpc('news_quota_used', {
    org_id: orgId,
  });
  // An unreadable count leaves the decision to the trigger.
  if (!quotaError && typeof used === 'number' && used >= limit) {
    return { ok: false, message: quotaReachedMessage(limit) };
  }
  return { ok: true, limit };
}

/** A refusal from the policies or the quota trigger, in words. The quota sentence names n. */
function postingErrorMessage(error: DatabaseError, limit: number | null): string {
  if (isQuotaError(error)) return limit === null ? QUOTA_USED_MESSAGE : quotaReachedMessage(limit);
  if (isMissingMembershipError(error) || isPermissionError(error)) return POSTING_PAUSED_MESSAGE;
  return SAVE_FAILED_MESSAGE;
}

function slugSuffix(): string {
  return globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 6);
}

export async function composeNews(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const values = formValues(formData);
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message, {}, values);
  const member = resolved.member;

  const parsed = newsComposeSchema.safeParse(newsComposeFormInput(formData));
  if (!parsed.success) {
    return actionError(CHECK_FIELDS_MESSAGE, fieldErrorsFrom(parsed.error.issues), values);
  }
  const input = parsed.data;
  const now = new Date();
  const plan = resolvePublishTime(input.when, input.schedule_at, now);
  if (!plan.ok) return actionError(CHECK_FIELDS_MESSAGE, { [plan.field]: plan.message }, values);

  const excerpt = excerptFromMarkdown(input.body);
  if (!excerpt) return actionError(CHECK_FIELDS_MESSAGE, { body: EMPTY_EXCERPT_MESSAGE }, values);

  const posting = await checkPosting(member, plan.status === 'published');
  if (!posting.ok) return actionError(posting.message, {}, values);

  const slug = newsSlug(input.headline, plan.publishedAt ?? now);
  const row = {
    org_id: member.orgId,
    slug,
    headline: input.headline,
    body: input.body,
    excerpt,
    category: input.category,
    source: 'member',
    external: false,
    featured: false,
    status: plan.status,
    published_at: plan.publishedAt ? plan.publishedAt.toISOString() : null,
  };
  let { error } = await member.supabase.from('news_items').insert(row);
  if (isUniqueViolation(error)) {
    // The same headline on the same day: keep the readable slug and add a short suffix.
    ({ error } = await member.supabase
      .from('news_items')
      .insert({ ...row, slug: `${slug}-${slugSuffix()}` }));
  }
  if (error) return actionError(postingErrorMessage(error, posting.limit), {}, values);

  revalidatePath(NEWS_PATH);
  if (plan.status === 'draft') {
    return actionSuccess('Your draft is saved. Publish it from the list below when it is ready.');
  }
  if (plan.publishedAt && plan.publishedAt.getTime() > now.getTime()) {
    return actionSuccess(
      `Your story is scheduled for ${formatDateTimeCard(plan.publishedAt)}. It appears on News then.`,
    );
  }
  return actionSuccess('Your story is published on News.');
}

export async function publishDraft(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const member = resolved.member;
  const parsed = newsItemIdSchema.safeParse({ id: formData.get('id') });
  if (!parsed.success) return actionError(parsed.error.issues[0].message);

  const posting = await checkPosting(member, true);
  if (!posting.ok) return actionError(posting.message);

  const { data, error } = await member.supabase
    .from('news_items')
    .update({ status: 'published', published_at: new Date().toISOString() })
    .eq('id', parsed.data.id)
    .eq('org_id', member.orgId)
    .eq('source', 'member')
    .eq('status', 'draft')
    .eq('moderated', false)
    .select('id');
  if (error) return actionError(postingErrorMessage(error, posting.limit));
  if (!data || data.length === 0) return actionError('That draft could not be found.');
  revalidatePath(NEWS_PATH);
  return actionSuccess('Your story is published on News.');
}

/** The status a hide or an unhide starts from. */
const STATUS_BEFORE = { hidden: 'published', published: 'hidden' } as const;

/** What a member hears after an unhide: back on News, or back on its schedule. */
function unhiddenMessage(publishedAt: string | null | undefined, now: Date): string {
  const at = publishedAt ? Date.parse(publishedAt) : Number.NaN;
  if (Number.isFinite(at) && at > now.getTime()) {
    return `The story is no longer hidden. It is scheduled for ${formatDateTimeCard(publishedAt)} and appears on News then.`;
  }
  return 'The story is back on News.';
}

/**
 * Hide a published story or unhide a hidden one. Only the member's own member-posted stories, and
 * never one an admin moderated: that one stays hidden until the coalition says otherwise.
 */
export async function setNewsStatus(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const member = resolved.member;
  const parsed = newsStatusSchema.safeParse({
    id: formData.get('id'),
    status: formData.get('status'),
  });
  if (!parsed.success) return actionError(parsed.error.issues[0].message);
  const { id, status } = parsed.data;

  const { data, error } = await member.supabase
    .from('news_items')
    .update({ status })
    .eq('id', id)
    .eq('org_id', member.orgId)
    .eq('source', 'member')
    .eq('status', STATUS_BEFORE[status])
    .eq('moderated', false)
    .select('id, published_at');
  if (error) {
    return actionError(
      isPermissionError(error)
        ? 'That change needs a membership in good standing. See the Membership tab.'
        : SAVE_FAILED_MESSAGE,
    );
  }
  const row = data?.[0];
  if (!row) return actionError(STORY_NOT_CHANGED_MESSAGE);
  revalidatePath(NEWS_PATH);
  return actionSuccess(
    status === 'hidden'
      ? 'The story is hidden from News.'
      : unhiddenMessage(row.published_at, new Date()),
  );
}

export async function deleteDraft(
  _previous: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const resolved = await resolveActionMember();
  if (!resolved.ok) return actionError(resolved.message);
  const member = resolved.member;
  const parsed = newsItemIdSchema.safeParse({ id: formData.get('id') });
  if (!parsed.success) return actionError(parsed.error.issues[0].message);

  const { data, error } = await member.supabase
    .from('news_items')
    .delete()
    .eq('id', parsed.data.id)
    .eq('org_id', member.orgId)
    .eq('status', 'draft')
    .eq('moderated', false)
    .select('id');
  if (error) return actionError(SAVE_FAILED_MESSAGE);
  if (!data || data.length === 0) return actionError('That draft could not be found.');
  revalidatePath(NEWS_PATH);
  return actionSuccess('The draft is deleted.');
}
