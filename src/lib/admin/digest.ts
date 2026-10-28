// The weekly admin digest (SPEC 8.3): the claims made and the RSS feeds imported in the last seven
// days, sent to the coalition's admin address. A weekly cron route calls sendAdminDigest with the
// service role client; this module reads and sends, and never throws for a missing address or a
// failed email.
//
// The recipient is adminNoticeAddress() from src/lib/claims/notify.ts, the address the claim
// notices use. It is [CONFIRM] SPEC 8.3 and 14 item 8 and null today, so the digest is built and
// then skipped, with the reason, until Luke supplies the address. No address is invented here.

import 'server-only';

import { adminNoticeAddress } from '@/lib/claims/notify';
import {
  adminDigest,
  sendEmail,
  siteUrl,
  type AdminDigestInput,
  type DigestClaim,
  type DigestImport,
  type SendEmailResult,
} from '@/lib/email';
import type { EmailMessage } from '@/lib/email/send';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

/** How far back the digest looks. */
export const DIGEST_WINDOW_DAYS = 7;

/** The most claims or feeds one digest lists; a week has far fewer. */
export const DIGEST_ROW_LIMIT = 500;

/** What a feed with no status yet shows. */
const NO_STATUS = 'Not fetched yet';

interface ClaimRow {
  method: string;
  status: string;
  created_at: string;
  organizations: unknown;
}

interface FeedRow {
  org_id: string;
  url: string;
  last_status: string | null;
  organizations: unknown;
}

/** The embedded organization's name: PostgREST returns an object, a one-element array or null. */
function organizationName(value: unknown): string {
  const row = Array.isArray(value) ? value[0] : value;
  const name = (row as { name?: unknown } | null | undefined)?.name;
  return typeof name === 'string' && name.trim() ? name : 'An organization no longer listed';
}

/** The start of the digest window: DIGEST_WINDOW_DAYS before now. */
export function digestWindowStart(now: Date): Date {
  return new Date(now.getTime() - DIGEST_WINDOW_DAYS * 24 * 60 * 60 * 1000);
}

/**
 * The digest's content: every claim created in the window, oldest first, with its method and
 * where it stands (pending claims wait in the queue at /admin/claims), and every feed the hourly
 * import fetched in the window with the stories it imported then and its last status.
 */
export async function readAdminDigest(
  admin: AdminSupabaseClient,
  now: Date = new Date(),
): Promise<AdminDigestInput> {
  const since = digestWindowStart(now);
  const sinceIso = since.toISOString();
  const reviewUrl = `${siteUrl()}/admin/claims`;

  const claimsRead = await admin
    .from('org_claims')
    .select('method, status, created_at, organizations(name)')
    .gte('created_at', sinceIso)
    .order('created_at', { ascending: true })
    .limit(DIGEST_ROW_LIMIT);
  if (claimsRead.error) {
    throw new Error(`Could not read the week's claims: ${claimsRead.error.message}`);
  }
  const newClaims: DigestClaim[] = ((claimsRead.data ?? []) as unknown as ClaimRow[]).map(
    (row) => ({
      orgName: organizationName(row.organizations),
      method: row.method,
      status: row.status,
      submittedOn: row.created_at,
      reviewUrl,
    }),
  );

  const feedsRead = await admin
    .from('rss_feeds')
    .select('org_id, url, last_status, organizations(name)')
    .gte('last_fetched_at', sinceIso)
    .order('last_fetched_at', { ascending: false })
    .limit(DIGEST_ROW_LIMIT);
  if (feedsRead.error) {
    throw new Error(`Could not read the week's RSS feeds: ${feedsRead.error.message}`);
  }
  const feeds = (feedsRead.data ?? []) as unknown as FeedRow[];
  const imports: DigestImport[] = await Promise.all(
    feeds.map(async (feed) => {
      // Counted by Postgres, so a busy feed is never cut at max rows.
      const counted = await admin
        .from('news_items')
        .select('id', { count: 'exact', head: true })
        .eq('org_id', feed.org_id)
        .eq('source', 'rss')
        .gte('created_at', sinceIso);
      if (counted.error) {
        throw new Error(`Could not count the week's RSS stories: ${counted.error.message}`);
      }
      return {
        orgName: organizationName(feed.organizations),
        feedUrl: feed.url,
        itemsImported: counted.count ?? 0,
        status: feed.last_status?.trim() || NO_STATUS,
      };
    }),
  );

  return { newClaims, imports, weekOf: since };
}

export type AdminDigestOutcome =
  | { status: 'sent'; to: string; claims: number; feeds: number }
  | { status: 'skipped'; reason: string; claims: number; feeds: number }
  | { status: 'failed'; error: string; claims: number; feeds: number };

export interface SendAdminDigestOptions {
  now?: Date;
  /** The recipient. Defaults to adminNoticeAddress(); null skips the send. */
  to?: string | null;
  /** Injected by tests. Defaults to sendEmail, which skips quietly without a Resend key. */
  send?: (message: EmailMessage) => Promise<SendEmailResult>;
}

/**
 * Read the week and email the digest to the admin address. Without an address the digest is
 * not sent and the outcome says why; a failed email comes back as failed. A failed read throws,
 * so the route can answer with an error status.
 */
export async function sendAdminDigest(
  admin: AdminSupabaseClient,
  options: SendAdminDigestOptions = {},
): Promise<AdminDigestOutcome> {
  const input = await readAdminDigest(admin, options.now ?? new Date());
  const counts = { claims: input.newClaims.length, feeds: input.imports.length };
  const to = options.to === undefined ? adminNoticeAddress() : options.to?.trim() || null;
  if (!to) {
    return {
      status: 'skipped',
      reason: 'No admin email address is set (SPEC 8.3 and 14 item 8), so the digest was not sent.',
      ...counts,
    };
  }
  const send = options.send ?? sendEmail;
  const result = await send({ to, ...adminDigest(input) });
  if ('sent' in result) return { status: 'sent', to, ...counts };
  if ('skipped' in result) return { status: 'skipped', reason: result.reason, ...counts };
  return { status: 'failed', error: result.error, ...counts };
}
