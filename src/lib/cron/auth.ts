// Vercel Cron calls /api/cron/* with "Authorization: Bearer <CRON_SECRET>". Every cron route checks
// the header through this helper before doing anything (SPEC 9, 7.4, 8.2).

import { timingSafeEqual } from 'node:crypto';

export function isCronAuthorized(request: Request, secret = process.env.CRON_SECRET): boolean {
  if (!secret) return false;
  const header = request.headers.get('authorization') ?? '';
  const expected = `Bearer ${secret}`;
  if (header.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(header), Buffer.from(expected));
}

/** A 401 response for an unauthorized cron call. */
export function cronUnauthorized(): Response {
  return Response.json({ error: 'Unauthorized' }, { status: 401 });
}
