// GET /join/search?q= : organizations by name or EIN for the join flow's picker (SPEC 5.7).
// Answers { items } with OrgPick rows; a term under two characters answers no items. The data is
// the public Directory, so no sign-in is needed.

import { data } from '@/lib/data';

import { JOIN_SEARCH_LIMIT, joinSearchTerm } from '../_lib/search';

const NO_STORE = { 'Cache-Control': 'no-store' };

export async function GET(request: Request): Promise<Response> {
  const term = joinSearchTerm(new URL(request.url).searchParams.get('q'));
  if (term === null) return Response.json({ items: [] }, { headers: NO_STORE });
  try {
    const items = await data.findOrganizationsByNameOrEin(term, JOIN_SEARCH_LIMIT);
    return Response.json({ items }, { headers: NO_STORE });
  } catch (error) {
    console.error(
      '[join] Organization search failed:',
      error instanceof Error ? error.message : error,
    );
    return Response.json(
      { items: [], error: 'Search is not available right now.' },
      { status: 500, headers: NO_STORE },
    );
  }
}
