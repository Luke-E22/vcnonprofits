// News moderation in the admin (SPEC 4 news_items, 5.12, 9): the list filters and read, the
// coalition compose schema, and the row a coalition announcement is written as. The excerpt comes
// from the same helper member posts use, so it is the first paragraph and never editorialized.

import 'server-only';

import { z } from 'zod';

import { NEWS_CATEGORIES } from '@/data/cause-areas';
import { excerptFromMarkdown } from '@/lib/news/excerpt';
import { newsSlug } from '@/lib/news/slug';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import { NEWS_SOURCES, NEWS_STATUSES, type NewsItemInsert } from '@/lib/supabase/types';

import { asSingle, pageParam, param } from './rows';
import type { SearchParamsRecord } from './organizations';

export const ADMIN_NEWS_PAGE_SIZE = 50;

export interface NewsFilters {
  status: string;
  source: string;
  page: number;
}

export function parseNewsFilters(searchParams: SearchParamsRecord): NewsFilters {
  const status = param(searchParams.status);
  const source = param(searchParams.source);
  return {
    status: (NEWS_STATUSES as readonly string[]).includes(status) ? status : '',
    source: (NEWS_SOURCES as readonly string[]).includes(source) ? source : '',
    page: pageParam(searchParams.page),
  };
}

export interface AdminNewsRow {
  id: string;
  slug: string | null;
  headline: string;
  source: string;
  status: string;
  category: string | null;
  featured: boolean;
  external: boolean;
  url: string | null;
  published_at: string | null;
  created_at: string;
  organization: { name: string; slug: string } | null;
}

const NEWS_COLUMNS =
  'id, slug, headline, source, status, category, featured, external, url, published_at, created_at, organizations(name, slug)';

/** Every item, newest first: by publication time, then creation time, so drafts sort too. */
export async function listAdminNews(
  admin: AdminSupabaseClient,
  filters: NewsFilters,
): Promise<{ rows: AdminNewsRow[]; total: number }> {
  let query = admin.from('news_items').select(NEWS_COLUMNS, { count: 'exact' });
  if (filters.status) query = query.eq('status', filters.status);
  if (filters.source) query = query.eq('source', filters.source);
  const from = (filters.page - 1) * ADMIN_NEWS_PAGE_SIZE;
  const { data, error, count, status } = await query
    .order('published_at', { ascending: false, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
    .range(from, from + ADMIN_NEWS_PAGE_SIZE - 1);
  if (error) {
    if (error.code === 'PGRST103' || status === 416) return { rows: [], total: 0 };
    throw new Error(`Could not list news: ${error.message}`);
  }
  const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => ({
    id: String(row.id),
    slug: (row.slug as string | null) ?? null,
    headline: String(row.headline),
    source: String(row.source),
    status: String(row.status),
    category: (row.category as string | null) ?? null,
    featured: Boolean(row.featured),
    external: Boolean(row.external),
    url: (row.url as string | null) ?? null,
    published_at: (row.published_at as string | null) ?? null,
    created_at: String(row.created_at),
    organization: asSingle<{ name: string; slug: string }>(row.organizations),
  }));
  return { rows, total: count ?? 0 };
}

export const NEWS_CATEGORY_VALUES = NEWS_CATEGORIES as readonly string[];

/** The coalition announcement form. */
export const coalitionPostSchema = z.object({
  headline: z
    .string()
    .trim()
    .min(1, 'Enter a headline.')
    .max(200, 'Keep the headline to 200 characters or fewer.'),
  body: z
    .string()
    .trim()
    .min(1, 'Write the announcement.')
    .max(20000, 'Keep the announcement to 20,000 characters or fewer.')
    .refine(
      (body) => excerptFromMarkdown(body).length > 0,
      'Start the announcement with a paragraph of text.',
    ),
  category: z.enum(NEWS_CATEGORIES, { message: 'Choose a category.' }),
  featured: z.boolean(),
});

export type CoalitionPostValues = z.output<typeof coalitionPostSchema>;

/** The news_items row for a coalition announcement, published now (SPEC 4, 9). */
export function coalitionNewsRow(
  values: CoalitionPostValues,
  slug: string,
  now: Date,
): NewsItemInsert {
  return {
    org_id: null,
    slug,
    headline: values.headline,
    body: values.body,
    excerpt: excerptFromMarkdown(values.body),
    url: null,
    external: false,
    category: values.category,
    featured: values.featured,
    status: 'published',
    source: 'coalition',
    published_at: now.toISOString(),
    rss_guid: null,
  };
}

/**
 * A slug no story uses yet: the headline-and-date slug, then the same with -2, -3 and so on.
 * news_items.slug is unique across the site.
 */
export async function availableNewsSlug(
  admin: AdminSupabaseClient,
  headline: string,
  now: Date,
): Promise<string> {
  const base = newsSlug(headline, now);
  const { data, error } = await admin.from('news_items').select('slug').like('slug', `${base}%`);
  if (error) throw new Error(`Could not check the story slug: ${error.message}`);
  const taken = new Set(((data ?? []) as Array<{ slug: string | null }>).map((row) => row.slug));
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const candidate = `${base}-${n}`;
    if (!taken.has(candidate)) return candidate;
  }
}
