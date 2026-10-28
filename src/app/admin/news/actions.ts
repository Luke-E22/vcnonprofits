'use server';

// News moderation (SPEC 5.12, 9): hide any published item and unhide it, feature coalition
// announcements, change a category, and post a coalition announcement.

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
 * Hide a published item, or unhide a hidden one. Only a published story can be hidden, so a hidden
 * story was always published before and unhiding puts it back as it was. A draft is the member's
 * own and is never published from here. Each write names the status it expects, so a story that
 * changed since the page was drawn is left alone.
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
  const [from, to] = visibility === 'hide' ? ['published', 'hidden'] : ['hidden', 'published'];
  const { data, error } = await context.admin
    .from('news_items')
    .update({ status: to })
    .eq('id', id)
    .eq('status', from)
    .select('id');
  if (error) return actionError(`The story was not changed: ${error.message}`);
  if (!data || data.length === 0) {
    refreshNews();
    return actionError(
      visibility === 'hide'
        ? 'Only a published story can be hidden. This one is a draft or already hidden.'
        : 'This story is not hidden, so there is nothing to unhide.',
    );
  }
  refreshNews();
  return actionOk(visibility === 'hide' ? 'Story hidden.' : 'Story published again.');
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
