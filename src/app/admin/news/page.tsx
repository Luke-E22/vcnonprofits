import type { Metadata } from 'next';
import Link from 'next/link';
import { Pagination } from '@/components/content';
import { SelectField, SubmitButton } from '@/components/form';
import { Button } from '@/components/ui';
import { AdminActionForm } from '@/components/admin/AdminActionForm';
import { AdminCell, AdminRowHeader, AdminTable } from '@/components/admin/AdminTable';
import { AdminUnavailable } from '@/components/admin/AdminUnavailable';
import { CoalitionPostForm } from '@/components/admin/CoalitionPostForm';
import { site } from '@/config/site';
import { formatCount, formatDateCard } from '@/lib/data/format';
import { hasStoryPage } from '@/lib/data/shared';
import { getAdminContext } from '@/lib/admin/guard';
import {
  ADMIN_NEWS_PAGE_SIZE,
  listAdminNews,
  NEWS_CATEGORY_VALUES,
  parseNewsFilters,
  type AdminNewsRow,
} from '@/lib/admin/news';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { queryString, totalPages } from '@/lib/admin/rows';
import {
  postCoalitionAnnouncement,
  setNewsCategory,
  setNewsFeatured,
  setNewsVisibility,
} from './actions';

export const metadata: Metadata = {
  title: 'News',
  description: 'Moderate every News item, feature coalition announcements and post a new one.',
};

const STATUS_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'published', label: 'Published' },
  { value: 'hidden', label: 'Hidden by the member' },
  { value: 'draft', label: 'Draft' },
];

const MODERATED_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'yes', label: 'Hidden by an admin' },
  { value: 'no', label: 'Not hidden by an admin' },
];

const SOURCE_OPTIONS = [
  { value: '', label: 'Any' },
  { value: 'member', label: 'Member' },
  { value: 'rss', label: 'RSS' },
  { value: 'coalition', label: 'Coalition' },
];

const SOURCE_LABELS: Record<string, string> = {
  member: 'Member',
  rss: 'RSS',
  coalition: 'Coalition',
};
/** The status is the member's; an admin hide is shown beside it, never as a status. */
const STATUS_LABELS: Record<string, string> = {
  published: 'Published',
  hidden: 'Hidden by the member',
  draft: 'Draft',
};

const CATEGORY_OPTIONS = NEWS_CATEGORY_VALUES.map((category) => ({
  value: category,
  label: category,
}));

function HeadlineCell({ item }: { item: AdminNewsRow }) {
  const external = item.external || item.source === 'rss';
  if (external && item.url) {
    return (
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        className="text-link underline underline-offset-2"
      >
        {item.headline}
        <span className="sr-only"> (opens the source in a new tab)</span>
      </a>
    );
  }
  // Only a story the public can read links to its page; any other would be a 404.
  if (item.onFeed && hasStoryPage(item)) {
    return (
      <Link href={`/news/${item.slug}`} className="text-link underline underline-offset-2">
        {item.headline}
      </Link>
    );
  }
  return <>{item.headline}</>;
}

function RowActions({ item }: { item: AdminNewsRow }) {
  // Hide and Unhide set the admin hide (moderated) and never the status, so Unhide gives the story
  // back to the member exactly as they left it. A draft is not on the feed and stays theirs. The
  // form keeps its key when the row flips, so an outcome with details (an unhidden story that
  // stays off the feed, and why) or an error still shows after the page refreshes.
  const hidden = item.moderated;
  const canToggle = hidden || item.status !== 'draft';
  return (
    <div className="flex flex-col items-start gap-space-1">
      {canToggle ? (
        <AdminActionForm
          key={`visibility-${item.id}`}
          action={setNewsVisibility}
          showSuccess={false}
        >
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="visibility" value={hidden ? 'unhide' : 'hide'} />
          <SubmitButton
            variant="quiet"
            pendingLabel="Saving"
            aria-label={`${hidden ? 'Unhide' : 'Hide'} ${item.headline}`}
          >
            {hidden ? 'Unhide' : 'Hide'}
          </SubmitButton>
        </AdminActionForm>
      ) : (
        <span className="t-body-sm text-ink-muted">Draft: not on the feed</span>
      )}
      {item.source === 'coalition' ? (
        <AdminActionForm
          key={item.featured ? `unfeature-${item.id}` : `feature-${item.id}`}
          action={setNewsFeatured}
          showSuccess={false}
        >
          <input type="hidden" name="id" value={item.id} />
          <input type="hidden" name="featured" value={item.featured ? 'false' : 'true'} />
          <SubmitButton
            variant="quiet"
            pendingLabel="Saving"
            aria-label={`${item.featured ? 'Unfeature' : 'Feature'} ${item.headline}`}
          >
            {item.featured ? 'Unfeature' : 'Feature'}
          </SubmitButton>
        </AdminActionForm>
      ) : null}
    </div>
  );
}

export default async function AdminNewsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  const context = await getAdminContext('/admin/news');
  const heading = (
    <h2 id="news-heading" className="t-heading-1">
      News
    </h2>
  );
  if (context.kind !== 'ready') {
    return (
      <section aria-labelledby="news-heading" className="flex flex-col gap-space-5">
        {heading}
        <AdminUnavailable reason={context.kind} />
      </section>
    );
  }

  const filters = parseNewsFilters(await searchParams);
  const { rows, total } = await listAdminNews(context.admin, filters);
  const pages = totalPages(total, ADMIN_NEWS_PAGE_SIZE);

  return (
    <div className="flex flex-col gap-space-7">
      <section aria-labelledby="news-heading" className="flex flex-col gap-space-5">
        {heading}
        <p className="t-body vcn-prose text-ink-muted">
          Every item, newest first. Hide takes a story off the site without deleting it or changing
          its status, and the member can no longer edit, unhide or delete it. Unhide lifts the admin
          hide and leaves the story as the member had it. Drafts belong to the member and are not
          changed here. Only coalition announcements can be featured.
        </p>
        <form
          method="get"
          action="/admin/news"
          aria-label="Filter News"
          className="flex flex-col gap-space-4"
        >
          <div className="grid gap-space-4 md:grid-cols-2 lg:grid-cols-3">
            <SelectField
              id="status"
              label="Status"
              options={STATUS_OPTIONS}
              defaultValue={filters.status}
            />
            <SelectField
              id="source"
              label="Source"
              options={SOURCE_OPTIONS}
              defaultValue={filters.source}
            />
            <SelectField
              id="moderated"
              label="Admin hide"
              options={MODERATED_OPTIONS}
              defaultValue={filters.moderated}
            />
          </div>
          <div className="flex flex-wrap gap-space-3">
            <Button type="submit" variant="secondary">
              Apply filters
            </Button>
            <Button variant="quiet" href="/admin/news">
              Clear filters
            </Button>
          </div>
        </form>
        <p className="t-body-sm text-ink-muted">
          {total === 1 ? '1 item' : `${formatCount(total)} items`}
          {pages > 1 ? `, page ${Math.min(filters.page, pages)} of ${pages}` : ''}
        </p>
        {rows.length === 0 ? (
          <p className="t-body">No News items match these filters.</p>
        ) : (
          <AdminTable
            caption="News items"
            columns={['Headline', 'From', 'Source', 'Status', 'Published', 'Category', 'Actions']}
          >
            {rows.map((item) => (
              <tr key={item.id}>
                <AdminRowHeader className="min-w-60">
                  <HeadlineCell item={item} />
                  {item.featured ? (
                    <span className="t-caption block text-gold">Featured</span>
                  ) : null}
                </AdminRowHeader>
                <AdminCell>
                  {item.organization?.name ?? site.name}
                  {item.organization && !item.organization.public ? (
                    <span className="t-caption block text-ink-muted">
                      Profile hidden, so its stories are off the feed
                    </span>
                  ) : null}
                </AdminCell>
                <AdminCell>{SOURCE_LABELS[item.source] ?? item.source}</AdminCell>
                <AdminCell>
                  {STATUS_LABELS[item.status] ?? item.status}
                  {item.moderated ? (
                    <span className="t-caption block text-ink-muted">Hidden by an admin</span>
                  ) : null}
                </AdminCell>
                <AdminCell className="whitespace-nowrap">
                  {item.published_at ? formatDateCard(item.published_at) : 'Not published'}
                </AdminCell>
                <AdminCell className="min-w-56">
                  <AdminActionForm
                    action={setNewsCategory}
                    showSuccess={false}
                    className="flex flex-col items-start gap-space-2"
                  >
                    <input type="hidden" name="id" value={item.id} />
                    <SelectField
                      id={`category-${item.id}`}
                      name="category"
                      label="Category"
                      options={CATEGORY_OPTIONS}
                      placeholder={item.category ? undefined : 'Choose a category'}
                      defaultValue={item.category ?? undefined}
                    />
                    <SubmitButton
                      variant="quiet"
                      pendingLabel="Saving"
                      aria-label={`Save category for ${item.headline}`}
                    >
                      Save category
                    </SubmitButton>
                  </AdminActionForm>
                </AdminCell>
                <AdminCell>
                  <RowActions item={item} />
                </AdminCell>
              </tr>
            ))}
          </AdminTable>
        )}
        <Pagination
          page={filters.page}
          totalPages={pages}
          label="News pages"
          hrefFor={(page) =>
            `/admin/news${queryString({ status: filters.status, source: filters.source, moderated: filters.moderated, page: page > 1 ? page : null })}`
          }
        />
      </section>

      <section aria-labelledby="compose-heading" className="flex flex-col gap-space-5">
        <h3 id="compose-heading" className="t-heading-2">
          Post a coalition announcement
        </h3>
        <p className="t-body vcn-prose text-ink-muted">
          Posted under Ventura County Nonprofits, not a member, and published at once.
        </p>
        <CoalitionPostForm action={postCoalitionAnnouncement} />
      </section>
    </div>
  );
}
