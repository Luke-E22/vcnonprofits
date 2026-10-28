// Merge a duplicate organization into another one (SPEC 5.12 "merge duplicates").
//
// Everything that belongs to the source moves to the target: news_items, org_claims, rss_feeds,
// sign_ons, the membership when the target has none, and the claim itself when the target is
// unclaimed. The source is then hidden: irs_status 'unknown', out of Donor Match, and no longer
// claimed or verified, since its claim now lives on the target. It is never deleted.
//
// The merge is recorded as an admin hide (settings admin.hidden.<id>, see hides.ts), not in the
// public mission. irs_status is an IRS refresh column, so a monthly refresh can show the source
// again while its EIN is active in the IRS file; the record lets the Data screen hide it again, and
// donor_match_eligible, which the refresh never writes, keeps it out of Donor Match meanwhile.
//
// Why there is no transaction: supabase-js talks to PostgREST, which runs each request in its own
// transaction and has no way to group several. A database function could, but this unit adds no
// migration. So the writes are ordered instead, and every step is safe to run twice:
//   1. The checks read first. A refusal writes nothing.
//   2. The child rows move, one table at a time, each reading what it needs just before it
//      writes. Each move is "every row of the source", so a second run moves whatever the first
//      one left behind and moves nothing twice.
//   3. Featured is recomputed (reconcile_featured), since a membership may have moved.
//   4. The merge is recorded, then the source is hidden last. Until that write lands the source
//      is still active and visible, so a failure part way leaves no row attached to a hidden
//      organization: running the merge again finishes the job.

import 'server-only';

import { formatEin } from '@/lib/data/format';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { readHide, recordHide } from './hides';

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
  newsItemsMoved: number;
  /** RSS stories both organizations imported: the source's copy is hidden and moved. */
  newsDuplicatesHidden: number;
  claimsMoved: number;
  membership: 'moved' | 'kept' | 'none';
  /** True when the source's claimant now holds the target. */
  claimTransferred: boolean;
  profilesMoved: number;
  /** Things the admin must finish by hand. */
  notes: string[];
}

interface OrganizationRow {
  id: string;
  ein: string;
  name: string;
  slug: string;
  irs_status: string;
  claimed_by: string | null;
  verified: boolean;
  verified_at: string | null;
  founding_partner: boolean;
  featured_comped: boolean;
}

const ORG_COLUMNS =
  'id, ein, name, slug, irs_status, claimed_by, verified, verified_at, founding_partner, featured_comped' as const;

type Failure = { message: string } | null;

function check(context: string, error: Failure): void {
  if (error) throw new Error(`Merge stopped while ${context}: ${error.message}`);
}

function count(rows: unknown): number {
  return Array.isArray(rows) ? rows.length : 0;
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
  if (target.irs_status !== 'active') {
    throw new MergeRefusedError(
      `${target.name} is hidden (IRS status ${target.irs_status}). Merge into an active organization.`,
    );
  }
  // A source merged before and still hidden is done. One the IRS refresh showed again may be
  // merged again: every step below is safe to repeat, and the last one hides it once more.
  const earlier = await readHide(admin, source.id);
  if (earlier?.reason === 'merged' && source.irs_status !== 'active') {
    throw new MergeRefusedError(
      earlier.targetEin
        ? `${source.name} was already merged into ${formatEin(earlier.targetEin)}.`
        : `${source.name} was already merged.`,
    );
  }
  if (source.claimed_by && target.claimed_by && source.claimed_by !== target.claimed_by) {
    throw new MergeRefusedError(
      'Both organizations are claimed by different people. Settle which claim stands before merging.',
    );
  }

  const membershipsRead = await admin
    .from('memberships')
    .select('id, org_id')
    .in('org_id', [source.id, target.id]);
  check('reading memberships', membershipsRead.error);
  const memberships = (membershipsRead.data ?? []) as Array<{ id: string; org_id: string }>;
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

  // 2b. rss_feeds.
  const feedsMoved = await admin
    .from('rss_feeds')
    .update({ org_id: target.id })
    .eq('org_id', source.id)
    .select('id');
  check('moving RSS feeds', feedsMoved.error);

  // 2c. news_items: unique on (org_id, rss_guid). A story both organizations imported from the
  // same feed is hidden and loses its guid on the source's copy, so it can move without a clash.
  const sourceGuids = await admin
    .from('news_items')
    .select('id, rss_guid')
    .eq('org_id', source.id)
    .not('rss_guid', 'is', null);
  check('reading imported stories', sourceGuids.error);
  const guidRows = (sourceGuids.data ?? []) as Array<{ id: string; rss_guid: string }>;
  let newsDuplicatesHidden = 0;
  if (guidRows.length > 0) {
    const targetGuids = await admin
      .from('news_items')
      .select('rss_guid')
      .eq('org_id', target.id)
      .in(
        'rss_guid',
        guidRows.map((row) => row.rss_guid),
      );
    check("reading the target's imported stories", targetGuids.error);
    const taken = new Set(
      ((targetGuids.data ?? []) as Array<{ rss_guid: string }>).map((row) => row.rss_guid),
    );
    const duplicates = guidRows.filter((row) => taken.has(row.rss_guid)).map((row) => row.id);
    if (duplicates.length > 0) {
      const hidden = await admin
        .from('news_items')
        .update({ status: 'hidden', rss_guid: null })
        .in('id', duplicates);
      check('hiding duplicate imported stories', hidden.error);
      newsDuplicatesHidden = duplicates.length;
    }
  }
  const newsMoved = await admin
    .from('news_items')
    .update({ org_id: target.id })
    .eq('org_id', source.id)
    .select('id');
  check('moving stories', newsMoved.error);

  // 2d. org_claims.
  const claimsMoved = await admin
    .from('org_claims')
    .update({ org_id: target.id })
    .eq('org_id', source.id)
    .select('id');
  check('moving claims', claimsMoved.error);

  // 2e. memberships: unique on org_id, so it moves only when the target has none.
  let membership: MergeOutcome['membership'] = 'none';
  if (sourceMembership && !targetMembership) {
    const moved = await admin
      .from('memberships')
      .update({ org_id: target.id })
      .eq('id', sourceMembership.id);
    check('moving the membership', moved.error);
    membership = 'moved';
  } else if (sourceMembership && targetMembership) {
    membership = 'kept';
    notes.push(
      `Both organizations have a membership. ${source.name} keeps its own; cancel the duplicate subscription in Stripe.`,
    );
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

  if (source.founding_partner || source.featured_comped) {
    notes.push(
      `${source.name} was a founding partner or had a Featured comp. Set those flags on ${target.name} by hand if they should carry over.`,
    );
  }

  // 3. Featured follows the membership, so derive it again for both rows.
  const reconciled = await admin.rpc('reconcile_featured');
  check('recomputing Featured', reconciled.error);

  // 4. Record the merge, then hide the source last. Its claim now lives on the target, so the
  // source keeps no claimant and no Verified tag if a refresh ever shows it again.
  try {
    await recordHide(admin, {
      orgId: source.id,
      ein: source.ein,
      name: source.name,
      reason: 'merged',
      irsStatus: 'unknown',
      targetEin: target.ein,
      at: new Date().toISOString(),
    });
  } catch (error) {
    throw new Error(`Merge stopped while recording the merge: ${(error as Error).message}`);
  }
  const marked = await admin
    .from('organizations')
    .update({
      irs_status: 'unknown',
      donor_match_eligible: false,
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
    newsItemsMoved: count(newsMoved.data),
    newsDuplicatesHidden,
    claimsMoved: count(claimsMoved.data),
    membership,
    claimTransferred,
    profilesMoved,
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
  lines.push(
    outcome.membership === 'moved'
      ? 'Membership moved'
      : outcome.membership === 'kept'
        ? 'Membership not moved: the target already has one'
        : 'No membership to move',
  );
  if (outcome.claimTransferred) lines.push('Claim moved to the target');
  if (outcome.profilesMoved > 0) lines.push(`Member profiles moved: ${outcome.profilesMoved}`);
  return [...lines, ...outcome.notes];
}
