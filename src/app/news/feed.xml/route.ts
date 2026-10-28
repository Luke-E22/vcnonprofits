// GET /news/feed.xml: RSS 2.0 of everything published on News, newest first, 50 items
// (SPEC 5.6, 9). ?category= takes a cause area label, a cause area key or Coalition and narrows
// the feed to it; an unknown category is a 404 so a mistyped subscription fails loudly. Only the
// Next.js route fields are exported here; the helpers stay private to the module.

import { parseNewsCategory } from '@/components/news/filters';
import { data } from '@/lib/data';

import { FEED_ITEM_LIMIT, newsFeedXml } from './news-feed';

/** Feed readers carry no session, so their copy is cached at the edge for fifteen minutes. */
const PUBLIC_CACHE_CONTROL = 'public, s-maxage=900';
/**
 * A request with a Supabase session cookie is answered uncached: the data layer reads through the
 * cookie-bound client, which may refresh an expired session and set cookies on this response, and
 * a response that carries a session must never be stored where another reader could be served it.
 */
const PRIVATE_CACHE_CONTROL = 'private, no-store';

/** True when the request carries a Supabase auth cookie (sb-<project>-auth-token and its chunks). */
function hasSessionCookie(request: Request): boolean {
  const header = request.headers.get('cookie');
  if (!header) return false;
  return header.split(';').some((part) => part.trim().startsWith('sb-'));
}

function plainText(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function GET(request: Request): Promise<Response> {
  const requested = new URL(request.url).searchParams.get('category');
  const category = parseNewsCategory(requested);
  if (requested !== null && requested.trim() !== '' && !category) {
    return plainText('No News category by that name.', 404);
  }

  try {
    const page = await data.listNews({ category, page: 1, perPage: FEED_ITEM_LIMIT });
    return new Response(newsFeedXml({ items: page.items, category }), {
      status: 200,
      headers: {
        'Content-Type': 'application/rss+xml; charset=utf-8',
        'Cache-Control': hasSessionCookie(request) ? PRIVATE_CACHE_CONTROL : PUBLIC_CACHE_CONTROL,
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[news/feed.xml] ${message}`);
    return plainText('The News feed is unavailable right now. Try again shortly.', 503);
  }
}
