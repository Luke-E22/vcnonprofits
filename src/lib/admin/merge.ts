// Merge a duplicate organization into another one (SPEC 5.12 "merge duplicates").
//
// Everything that belongs to the source moves to the target: news_items, org_claims (but for an
// open claim by someone who already has one open on the target), rss_feeds (unless the target has
// a feed of its own, since the dashboard and the hourly import keep one feed per organization),
// sign_ons, the membership (when the target has none, or only a canceled one that the source's
// live membership replaces), and the claim itself when the target is unclaimed.
// Organizations merged into the source earlier now point at the target. The source is
// then hidden: admin_hidden true and merged_into the target, and no longer claimed or verified,
// since its claim now lives on the target. It is never deleted, and its irs_status is left as the
// IRS has it. The IRS refresh never writes admin_hidden or merged_into, so a merge outlives every
// refresh, and match_candidates leaves an admin-hidden row out of Donor Match.
//
// Why there is no transaction: supabase-js talks to PostgREST, which runs each request in its own
// transaction and has no way to group several. A database function could, but this unit adds no
// migration. So the writes are ordered instead, and every step is safe to run twice:
//   1. The checks read first. A refusal writes nothing.
//   2. The child rows move, one table at a time, each reading what it needs just before it
//      writes. Each move is "every row of the source", so a second run moves whatever the first
//      one left behind and moves nothing twice. Long id and guid lists are read a page at a time
//      and sent in chunks (chunkForFilter), so no request passes the gateway's URL limit.
//   3. Featured is recomputed (reconcile_featured), since a membership may have moved.
//   4. The source is hidden and marked merged last. Until that write lands merged_into is empty,
//      so a failure part way leaves a source the merge can run on again to finish the job.

import 'server-only';

import { formatEin } from '@/lib/data/format';
import { chunkForFilter } from '@/lib/irs/run-import';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

/** Rows per page when the merge reads every imported story of the source. */
const PAGE_SIZE = 1000;

/**
 * The claim statuses org_claims_open_per_person_key covers: one open claim per organization per
 * person.
 */
const OPEN_CLAIM_STATUSES = ['pending', 'approved'];

/** A membership row as the merge reads it. */
interface MembershipRow {
  id: string;
  org_id: string;
  /** Read since the live check needs it; a row read without it is treated as live. */
  status?: string | null;
  stripe_subscription_id?: string | null;
}

/**
 * A membership that still gives standing or bills: everything but canceled (the statuses
 * canStartNewSubscription and membership_in_good_standing treat as over). A row whose status was
 * not read counts as live, so nothing is replaced on a guess.
 */
function isLiveMembership(row: MembershipRow | null): boolean {
  if (!row) return false;
  return row.status !== 'canceled';
}

/** A merge that cannot go ahead. Nothing was written. */
export class MergeRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MergeRefusedError';
  }
}

export interface MergeInput {
  sourceId: string;
  /** With or without the dash. */
  targetEin: string;
}

export interface MergeOutcome {
  source: { id: string; ein: string; name: string };
  target: { id: string; ein: string; name: string; slug: string };
  signOnsMoved: number;
  /** Sign-ons on a position the target had already signed, removed so the count is not doubled. */
  signOnDuplicatesRemoved: number;
  rssFeedsMoved: number;
  /** RSS feeds left with the source because the target has a feed of its own. */
  rssFeedsKept?: number;
  newsItemsMoved: number;
  /** RSS stories both organizations imported: the source's copy is hidden by the admin and moved. */
  newsDuplicatesHidden: number;
  claimsMoved: number;
  /**
   * Open claims left with the source because the same person already has an open claim on the
   * target, which the one-open-claim index would refuse a second of.
   */
  claimsKept: number;
  /**
   * moved: the source's membership is the target's now (replacing a canceled one the target held,
   * see membershipReplaced). kept: the target keeps its own and the source keeps its.
   */
  membership: 'moved' | 'kept' | 'none';
  /** True when the target's canceled membership was removed so the source's live one could move. */
  membershipReplaced?: boolean;
  /** True when the source's claimant now holds the target. */
  claimTransferred: boolean;
  profilesMoved: number;
  /** Organizations merged into the source earlier, now recorded as merged into the target. */
  earlierMergesMoved: number;
  /** Things the admin must finish by hand. */
  notes: string[];
}

interface OrganizationRow {
  id: string;
  ein: string;
  name: string;
  slug: string;
  irs_status: string;
  admin_hidden: boolean;
  merged_into: string | null;
  claimed_by: string | null;
  verified: boolean;
  verified_at: string | null;
  founding_partner: boolean;
  featured_comped: boolean;
}

const ORG_COLUMNS =
  'id, ein, name, slug, irs_status, admin_hidden, merged_into, claimed_by, verified, verified_at, founding_partner, featured_comped' as const;

type Failure = { message: string } | null;

function check(context: string, error: Failure): void {
  if (error) throw new Error(`Merge stopped while ${context}: ${error.message}`);
}

function count(rows: unknown): number {
  return Array.isArray(rows) ? rows.length : 0;
}

/** Why a target cannot take a merge, or null when it can: it must be public. */
function hiddenTargetReason(target: OrganizationRow): string | null {
  if (target.merged_into) {
    return `${target.name} was itself merged into another organization. Merge into that one instead.`;
  }
  if (target.admin_hidden) {
    return `${target.name} is hidden by an admin. Unhide it first, or merge into a visible organization.`;
  }
  if (target.irs_status !== 'active') {
    return `${target.name} is hidden (IRS status ${target.irs_status}). Merge into an active organization.`;
  }
  return null;
}

export async function mergeOrganizations(
  admin: AdminSupabaseClient,
  input: MergeInput,
): Promise<MergeOutcome> {
  // Exactly nine digits: a short EIN is never padded into some other organization's.
  const targetEin = input.targetEin.replace(/[\s-]/g, '');
  if (!/^\d{9}$/.test(targetEin)) {
    throw new MergeRefusedError("Enter the nine digits of the target organization's EIN.");
  }

  // 1. The checks. Nothing is written until every one has passed.
  const sourceRead = await admin
    .from('organizations')
    .select(ORG_COLUMNS)
    .eq('id', input.sourceId)
    .maybeSingle();
  check('reading the organization', sourceRead.error);
  const source = sourceRead.data as OrganizationRow | null;
  if (!source) throw new MergeRefusedError('This organization no longer exists.');

  // A source merged before is done: merged_into is written last, so a merge that stopped part way
  // left it empty and may run again.
  if (source.merged_into) {
    const earlierRead = await admin
      .from('organizations')
      .select('ein')
      .eq('id', source.merged_into)
      .maybeSingle();
    check('reading the earlier merge', earlierRead.error);
    const earlier = earlierRead.data as { ein: string } | null;
    throw new MergeRefusedError(
      earlier
        ? `${source.name} was already merged into ${formatEin(earlier.ein)}.`
        : `${source.name} was already merged.`,
    );
  }

  const targetRead = await admin
    .from('organizations')
    .select(ORG_COLUMNS)
    .eq('ein', targetEin)
    .maybeSingle();
  check('reading the target', targetRead.error);
  const target = targetRead.data as OrganizationRow | null;
  if (!target) throw new MergeRefusedError(`No organization has the EIN ${targetEin}.`);
  if (target.id === source.id) {
    throw new MergeRefusedError('An organization cannot be merged into itself.');
  }
  const hiddenTarget = hiddenTargetReason(target);
  if (hiddenTarget) throw new MergeRefusedError(hiddenTarget);
  if (source.claimed_by && target.claimed_by && source.claimed_by !== target.claimed_by) {
    throw new MergeRefusedError(
      'Both organizations are claimed by different people. Settle which claim stands before merging.',
    );
  }

  const membershipsRead = await admin
    .from('memberships')
    .select('id, org_id, status, stripe_subscription_id')
    .in('org_id', [source.id, target.id]);
  check('reading memberships', membershipsRead.error);
  const memberships = (membershipsRead.data ?? []) as MembershipRow[];
  const sourceMembership = memberships.find((row) => row.org_id === source.id) ?? null;
  const targetMembership = memberships.find((row) => row.org_id === target.id) ?? null;

  const notes: string[] = [];

  // 2a. sign_ons: unique on (position_id, org_id). A position both organizations signed keeps the
  // target's row; the source's duplicate is removed so the Policy Agenda count is not doubled.
  const sourceSignOns = await admin
    .from('sign_ons')
    .select('id, position_id')
    .eq('org_id', source.id);
  check('reading sign-ons', sourceSignOns.error);
  const targetSignOns = await admin.from('sign_ons').select('position_id').eq('org_id', target.id);
  check("reading the target's sign-ons", targetSignOns.error);
  const signedByTarget = new Set(
    ((targetSignOns.data ?? []) as Array<{ position_id: string }>).map((row) => row.position_id),
  );
  const duplicateSignOns = (
    (sourceSignOns.data ?? []) as Array<{ id: string; position_id: string }>
  )
    .filter((row) => signedByTarget.has(row.position_id))
    .map((row) => row.id);
  if (duplicateSignOns.length > 0) {
    const removed = await admin.from('sign_ons').delete().in('id', duplicateSignOns);
    check('removing duplicate sign-ons', removed.error);
  }
  const signOnsMoved = await admin
    .from('sign_ons')
    .update({ org_id: target.id })
    .eq('org_id', source.id)
    .select('id');
  check('moving sign-ons', signOnsMoved.error);

  // 2b. rss_feeds. The dashboard's RSS tab shows one feed per organization (the oldest) while the
  // hourly import reads every row, so a target that has a feed keeps only its own: the source's
  // stays with the source, which is hidden, so the import skips it, and the admin is told which
  // address stayed behind.
  const targetFeeds = await admin.from('rss_feeds').select('id').eq('org_id', target.id).limit(1);
  check("reading the target's RSS feeds", targetFeeds.error);
  let rssFeedsKept = 0;
  let feedsMoved: { data: unknown };
  if (count(targetFeeds.data) > 0) {
    const sourceFeeds = await admin.from('rss_feeds').select('id, url').eq('org_id', source.id);
    check('reading RSS feeds', sourceFeeds.error);
    const kept = (sourceFeeds.data ?? []) as Array<{ id: string; url: string }>;
    rssFeedsKept = kept.length;
    if (kept.length > 0) {
      notes.push(
        `${target.name} already has an RSS feed, so ${source.name}'s (${kept.map((feed) => feed.url).join(', ')}) stayed with it and is not imported. Change ${target.name}'s feed if that address is the right one.`,
      );
    }
    feedsMoved = { data: [] };
  } else {
    const moved = await admin
      .from('rss_feeds')
      .update({ org_id: target.id })
      .eq('org_id', source.id)
      .select('id');
    check('moving RSS feeds', moved.error);
    feedsMoved = moved;
  }

  // 2c. news_items: unique on (org_id, rss_guid). A story both organizations imported from the
  // same feed loses its guid on the source's copy, so it can move without a clash, and is hidden
  // the way an admin hides any story (moderated), so the feed does not show it twice. Its status
  // is not touched. A feed with a long history has thousands of guids, usually item URLs, so the
  // source's are read a page at a time and the lookups and writes go in chunks.
  const guidRows: Array<{ id: string; rss_guid: string }> = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const page = await admin
      .from('news_items')
      .select('id, rss_guid')
      .eq('org_id', source.id)
      .not('rss_guid', 'is', null)
      .order('id')
      .range(from, from + PAGE_SIZE - 1);
    check('reading imported stories', page.error);
    const rows = (page.data ?? []) as Array<{ id: string; rss_guid: string }>;
    guidRows.push(...rows);
    if (rows.length < PAGE_SIZE) break;
  }
  const taken = new Set<string>();
  for (const guids of chunkForFilter(guidRows.map((row) => row.rss_guid))) {
    const targetGuids = await admin
      .from('news_items')
      .select('rss_guid')
      .eq('org_id', target.id)
      .in('rss_guid', guids);
    check("reading the target's imported stories", targetGuids.error);
    for (const row of (targetGuids.data ?? []) as Array<{ rss_guid: string }>) {
      taken.add(row.rss_guid);
    }
  }
  const duplicateStories = guidRows.filter((row) => taken.has(row.rss_guid)).map((row) => row.id);
  for (const ids of chunkForFilter(duplicateStories)) {
    const hidden = await admin
      .from('news_items')
      .update({ moderated: true, rss_guid: null })
      .in('id', ids);
    check('hiding duplicate imported stories', hidden.error);
  }
  const newsMoved = await admin
    .from('news_items')
    .update({ org_id: target.id })
    .eq('org_id', source.id)
    .select('id');
  check('moving stories', newsMoved.error);

  // 2d. org_claims: one open (pending or approved) claim per organization per person
  // (org_claims_open_per_person_key). A person with an open claim on both organizations, such as
  // the same claimant on both, which the checks allow, or a pending document claim on each,
  // keeps the target's. The source's stays with the source, hidden with it, so the move never
  // breaks the index; nothing is deleted and no status changes.
  const sourceOpenClaims = await admin
    .from('org_claims')
    .select('id, user_id, status')
    .eq('org_id', source.id)
    .in('status', OPEN_CLAIM_STATUSES);
  check('reading claims', sourceOpenClaims.error);
  const targetOpenClaims = await admin
    .from('org_claims')
    .select('user_id')
    .eq('org_id', target.id)
    .in('status', OPEN_CLAIM_STATUSES);
  check("reading the target's claims", targetOpenClaims.error);
  const openOnTarget = new Set(
    ((targetOpenClaims.data ?? []) as Array<{ user_id: string }>).map((row) => row.user_id),
  );
  const keptClaims = (
    (sourceOpenClaims.data ?? []) as Array<{ id: string; user_id: string; status: string }>
  ).filter((row) => openOnTarget.has(row.user_id));
  let claimsMove = admin.from('org_claims').update({ org_id: target.id }).eq('org_id', source.id);
  if (keptClaims.length > 0) {
    claimsMove = claimsMove.not('id', 'in', `(${keptClaims.map((row) => row.id).join(',')})`);
  }
  const claimsMoved = await claimsMove.select('id');
  check('moving claims', claimsMoved.error);
  if (keptClaims.length > 0) {
    const pending = keptClaims.filter((row) => row.status === 'pending').length;
    notes.push(
      `${keptClaims.length === 1 ? 'One open claim' : `${keptClaims.length} open claims`} stayed with ${source.name}, because the same person already has an open claim on ${target.name}.` +
        (pending > 0
          ? ` Settle the pending ${pending === 1 ? 'one' : 'ones'} on ${source.name} in the claims queue.`
          : ''),
    );
  }

  // 2e. memberships: unique on org_id. The source's moves when the target has none. When the
  // target holds only a canceled one and the source's is live, the canceled row (no standing,
  // nothing billing) is removed first and the live one moves, so the target, which now has the
  // source's claim, stories and feed, keeps the paid membership and its Featured add-on. Two live
  // memberships stay where they are, and the admin is told which subscription is the extra one.
  let membership: MergeOutcome['membership'] = 'none';
  let membershipReplaced = false;
  const replaceTarget =
    sourceMembership !== null &&
    targetMembership !== null &&
    isLiveMembership(sourceMembership) &&
    !isLiveMembership(targetMembership);
  if (sourceMembership && (!targetMembership || replaceTarget)) {
    if (targetMembership && replaceTarget) {
      const removed = await admin
        .from('memberships')
        .delete()
        .eq('id', targetMembership.id)
        .eq('status', 'canceled');
      check("removing the target's canceled membership", removed.error);
      membershipReplaced = true;
      notes.push(
        `${target.name}'s canceled membership record was removed so ${source.name}'s membership could move to it.`,
      );
    }
    const moved = await admin
      .from('memberships')
      .update({ org_id: target.id })
      .eq('id', sourceMembership.id);
    check('moving the membership', moved.error);
    membership = 'moved';
  } else if (sourceMembership && targetMembership) {
    membership = 'kept';
    if (isLiveMembership(sourceMembership) && isLiveMembership(targetMembership)) {
      notes.push(
        sourceMembership.stripe_subscription_id
          ? `Both organizations have a live membership. ${target.name} keeps its own; cancel ${source.name}'s subscription ${sourceMembership.stripe_subscription_id} in the Stripe Dashboard if it duplicates it.`
          : `Both organizations have a live membership. ${target.name} keeps its own; end ${source.name}'s comped membership on its edit page if it duplicates it.`,
      );
    }
  }

  // 2f. The claim. The target takes the source's claimant when it has none; the profiles that
  // manage the source then manage the target. A target held by someone else was refused above.
  let claimTransferred = false;
  let profilesMoved = 0;
  if (source.claimed_by) {
    if (!target.claimed_by) {
      const claimed = await admin
        .from('organizations')
        .update({
          claimed_by: source.claimed_by,
          verified: source.verified,
          verified_at: source.verified_at,
        })
        .eq('id', target.id);
      check('moving the claim', claimed.error);
      claimTransferred = true;
    }
    const profiles = await admin
      .from('profiles')
      .update({ org_id: target.id })
      .eq('org_id', source.id)
      .select('id');
    check('moving the member profiles', profiles.error);
    profilesMoved = count(profiles.data);
  }

  // 2g. Organizations merged into the source earlier now point at the target, so the target's
  // page lists every organization that ended up in it.
  const earlierMerges = await admin
    .from('organizations')
    .update({ merged_into: target.id })
    .eq('merged_into', source.id)
    .select('id');
  check('moving earlier merges', earlierMerges.error);

  if (source.founding_partner || source.featured_comped) {
    notes.push(
      `${source.name} was a founding partner or had a Featured comp. Set those flags on ${target.name} by hand if they should carry over.`,
    );
  }

  // 3. Featured follows the membership, so derive it again for both rows.
  const reconciled = await admin.rpc('reconcile_featured');
  check('recomputing Featured', reconciled.error);

  // 4. Hide the source and mark it merged, last. Its claim now lives on the target, so the source
  // keeps no claimant and no Verified tag. irs_status stays as the IRS has it.
  const marked = await admin
    .from('organizations')
    .update({
      admin_hidden: true,
      merged_into: target.id,
      ...(source.claimed_by ? { claimed_by: null, verified: false, verified_at: null } : {}),
    })
    .eq('id', source.id);
  check('hiding the merged organization', marked.error);

  return {
    source: { id: source.id, ein: source.ein, name: source.name },
    target: { id: target.id, ein: target.ein, name: target.name, slug: target.slug },
    signOnsMoved: count(signOnsMoved.data),
    signOnDuplicatesRemoved: duplicateSignOns.length,
    rssFeedsMoved: count(feedsMoved.data),
    rssFeedsKept,
    newsItemsMoved: count(newsMoved.data),
    newsDuplicatesHidden: duplicateStories.length,
    claimsMoved: count(claimsMoved.data),
    claimsKept: keptClaims.length,
    membership,
    membershipReplaced,
    claimTransferred,
    profilesMoved,
    earlierMergesMoved: count(earlierMerges.data),
    notes,
  };
}

/** The lines the merge form shows after a merge. */
export function mergeSummary(outcome: MergeOutcome): string[] {
  const lines = [
    `Stories moved: ${outcome.newsItemsMoved}`,
    `Claims moved: ${outcome.claimsMoved}`,
    `RSS feeds moved: ${outcome.rssFeedsMoved}`,
    `Sign-ons moved: ${outcome.signOnsMoved}`,
  ];
  if (outcome.signOnDuplicatesRemoved > 0) {
    lines.push(`Duplicate sign-ons removed: ${outcome.signOnDuplicatesRemoved}`);
  }
  if (outcome.newsDuplicatesHidden > 0) {
    lines.push(`Duplicate imported stories hidden: ${outcome.newsDuplicatesHidden}`);
  }
  if ((outcome.rssFeedsKept ?? 0) > 0) {
    lines.push(`RSS feeds left with the merged organization: ${outcome.rssFeedsKept}`);
  }
  lines.push(
    outcome.membership === 'moved'
      ? outcome.membershipReplaced
        ? "Membership moved, replacing the target's canceled one"
        : 'Membership moved'
      : outcome.membership === 'kept'
        ? 'Membership not moved: the target already has one'
        : 'No membership to move',
  );
  if (outcome.claimTransferred) lines.push('Claim moved to the target');
  if (outcome.profilesMoved > 0) lines.push(`Member profiles moved: ${outcome.profilesMoved}`);
  if (outcome.earlierMergesMoved > 0) {
    lines.push(`Earlier merges now pointing at the target: ${outcome.earlierMergesMoved}`);
  }
  return [...lines, ...outcome.notes];
}
