'use server';

// News moderation (SPEC 5.12, 9): hide any story that is not a draft and unhide it, feature
// coalition announcements, change a category, and post a coalition announcement.

import { revalidatePath } from 'next/cache';

import {
  actionError,
  actionOk,
  errorText,
  formFlag,
  formText,
  formValues,
  invalidState,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { getAdminContext, unavailableState } from '@/lib/admin/guard';
import {
  availableNewsSlug,
  coalitionNewsRow,
  coalitionPostSchema,
  NEWS_CATEGORY_VALUES,
} from '@/lib/admin/news';
import { isUuid } from '@/lib/data/shared';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

function refreshNews(): void {
  revalidatePath('/admin/news');
  revalidatePath('/news', 'layout');
  revalidatePath('/');
}

async function readItem(admin: AdminSupabaseClient, id: string) {
  return admin.from('news_items').select('id, source, status').eq('id', id).maybeSingle();
}

/**
 * Hide a story, or lift the hide (SPEC 9 moderation). The admin hide is news_items.moderated and
 * nothing else: status stays the member's, so a draft is never published from here and a story the
 * member hid stays hidden when the admin hide is lifted. A member cannot edit, unhide or delete a
 * moderated story. A draft is not on the feed and is left to the member. Each write names the
 * moderation it expects, so a story that changed since the page was drawn is left alone.
 */
export async function setNewsVisibility(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/news');
  if (context.kind !== 'ready') return unavailableState(context);
  const id = formText(formData, 'id');
  const visibility = formText(formData, 'visibility');
  if (!isUuid(id) || (visibility !== 'hide' && visibility !== 'unhide')) {
    return actionError('This story could not be found.');
  }
  const hide = visibility === 'hide';
  let query = context.admin
    .from('news_items')
    .update({ moderated: hide })
    .eq('id', id)
    .eq('moderated', !hide);
  if (hide) query = query.neq('status', 'draft');
  const { data, error } = await query.select('id, status');
  if (error) return actionError(`The story was not changed: ${error.message}`);
  const rows = (data ?? []) as Array<{ id: string; status: string }>;
  if (rows.length === 0) {
    refreshNews();
    return actionError(
      hide
        ? 'This story is a draft or already hidden by an admin, so there is nothing to hide.'
        : 'This story is not hidden by an admin, so there is nothing to unhide.',
    );
  }
  refreshNews();
  if (hide) return actionOk('Story hidden.');
  const status = rows[0].status;
  if (status === 'published') return actionOk('Admin hide lifted.');
  // The row shows the new status but not that the story stays off the feed. That goes in the
  // details, which the quiet row form still shows (ActionMessage).
  return actionOk('Admin hide lifted.', [
    status === 'hidden'
      ? 'The member hid it too, so it stays off the feed.'
      : 'It is still a draft, so it stays off the feed.',
  ]);
}

/** Feature or unfeature a coalition announcement. Member and RSS items are refused. */
export async function setNewsFeatured(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/news');
  if (context.kind !== 'ready') return unavailableState(context);
  const id = formText(formData, 'id');
  const featured = formText(formData, 'featured');
  if (!isUuid(id) || (featured !== 'true' && featured !== 'false')) {
    return actionError('This story could not be found.');
  }
  const read = await readItem(context.admin, id);
  if (read.error) return actionError(`The story could not be read: ${read.error.message}`);
  if (!read.data) return actionError('This story could not be found.');
  if (read.data.source !== 'coalition') {
    return actionError('Only coalition announcements can be featured.');
  }
  const { error } = await context.admin
    .from('news_items')
    .update({ featured: featured === 'true' })
    .eq('id', id)
    .eq('source', 'coalition');
  if (error) return actionError(`The story was not changed: ${error.message}`);
  refreshNews();
  return actionOk(
    featured === 'true' ? 'Announcement featured.' : 'Announcement no longer featured.',
  );
}

/** Change an item's category to one of the cause areas or Coalition. */
export async function setNewsCategory(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/news');
  if (context.kind !== 'ready') return unavailableState(context);
  const id = formText(formData, 'id');
  const category = formText(formData, 'category');
  if (!isUuid(id)) return actionError('This story could not be found.');
  if (!NEWS_CATEGORY_VALUES.includes(category))
    return actionError('Choose a category from the list.');
  const { error } = await context.admin.from('news_items').update({ category }).eq('id', id);
  if (error) return actionError(`The category was not changed: ${error.message}`);
  refreshNews();
  return actionOk('Category saved.');
}

/** Post a coalition announcement: source coalition, no organization, published now. */
export async function postCoalitionAnnouncement(
  _state: AdminActionState,
  formData: FormData,
): Promise<AdminActionState> {
  const context = await getAdminContext('/admin/news');
  if (context.kind !== 'ready') return unavailableState(context);
  const values = formValues(formData);
  const parsed = coalitionPostSchema.safeParse({
    headline: formText(formData, 'headline'),
    body: formText(formData, 'body'),
    category: formText(formData, 'category'),
    featured: formFlag(formData, 'featured'),
  });
  if (!parsed.success) return invalidState(parsed.error, values);

  try {
    const now = new Date();
    const slug = await availableNewsSlug(context.admin, parsed.data.headline, now);
    const { error } = await context.admin
      .from('news_items')
      .insert(coalitionNewsRow(parsed.data, slug, now));
    if (error)
      return actionError(`The announcement was not posted: ${error.message}`, {}, [], values);
    refreshNews();
    return actionOk(`Announcement posted at /news/${slug}.`);
  } catch (error) {
    return actionError('The announcement was not posted.', {}, [errorText(error)], values);
  }
}
