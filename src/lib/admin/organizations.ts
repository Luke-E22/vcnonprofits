// Organizations in the admin (SPEC 4, 5.12, 8.2): the list filters, the list and row reads on the
// service role client, the edit and row edit schemas, and the save every edit goes through. Every
// organization is listed, hidden ones included, so an admin can find and restore one.
//
// Two things keep an organization from the public, and the admin keeps them apart:
// - irs_status is the IRS word on the exemption. The monthly refresh writes it; the admin only
//   reads it.
// - admin_hidden is an admin hide, and with merged_into the source of a merge. Hide and Unhide set
//   it and nothing else. The refresh never writes it, so a hide or a merge outlives every refresh.

import 'server-only';

import { z } from 'zod';

import { DESCRIPTION_MAX } from '@/app/dashboard/_lib/schemas';
import { CAUSE_KEYS } from '@/data/cause-areas';
import { CITIES, POSTAL_PLACE_NAMES } from '@/data/cities';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import { MEMBERSHIP_TIERS, type Membership, type Organization } from '@/lib/supabase/types';

import { membershipText } from './labels';
import { ensureFoundingMembership } from './memberships';
import {
  asSingle,
  embeddedEmail,
  likeText,
  param,
  pageParam,
  triState,
  type TriState,
} from './rows';

export const ADMIN_ORGANIZATIONS_PAGE_SIZE = 50;

export interface OrganizationFilters {
  q: string;
  claimed: TriState;
  verified: TriState;
  featured: TriState;
  /** A membership tier, "none" for organizations without a membership, or empty. */
  tier: string;
  city: string;
  cause: string;
  page: number;
}

export type SearchParamsRecord = Record<string, string | string[] | undefined>;

/** The city_normalized values an organization can carry: the ten cities and the postal places. */
export const ADMIN_CITY_OPTIONS: readonly string[] = [
  ...CITIES,
  ...[...new Set(Object.values(POSTAL_PLACE_NAMES))].filter(
    (place) => !(CITIES as readonly string[]).includes(place),
  ),
].sort((a, b) => a.localeCompare(b));

export function parseOrganizationFilters(searchParams: SearchParamsRecord): OrganizationFilters {
  const tier = param(searchParams.tier);
  const cause = param(searchParams.cause);
  return {
    q: param(searchParams.q),
    claimed: triState(searchParams.claimed),
    verified: triState(searchParams.verified),
    featured: triState(searchParams.featured),
    tier: tier === 'none' || (MEMBERSHIP_TIERS as readonly string[]).includes(tier) ? tier : '',
    city: param(searchParams.city),
    cause: (CAUSE_KEYS as readonly string[]).includes(cause) ? cause : '',
    page: pageParam(searchParams.page),
  };
}

/** The filters as query values, without the page, for pagination links. */
export function filterQuery(filters: OrganizationFilters): Record<string, string> {
  return {
    q: filters.q,
    claimed: filters.claimed,
    verified: filters.verified,
    featured: filters.featured,
    tier: filters.tier,
    city: filters.city,
    cause: filters.cause,
  };
}

export interface AdminOrganizationRow {
  id: string;
  ein: string;
  slug: string;
  name: string;
  city_normalized: string | null;
  irs_status: string;
  admin_hidden: boolean;
  merged_into: string | null;
  verified: boolean;
  featured: boolean;
  featured_comped: boolean;
  founding_partner: boolean;
  donor_match_eligible: boolean;
  tier: string | null;
  membershipStatus: string | null;
  claimedByEmail: string | null;
}

const LIST_COLUMNS =
  'id, ein, slug, name, city_normalized, irs_status, admin_hidden, merged_into, verified, featured, featured_comped, founding_partner, donor_match_eligible, claimed_by';

/** Digits and dashes only: the search is an EIN, whole or the start of one. */
export function einSearchDigits(q: string): string | null {
  if (!/^[\d\s-]+$/.test(q)) return null;
  const digits = q.replace(/\D/g, '');
  return digits.length > 0 ? digits.slice(0, 9) : null;
}

export async function listOrganizations(
  admin: AdminSupabaseClient,
  filters: OrganizationFilters,
): Promise<{ rows: AdminOrganizationRow[]; total: number }> {
  const membershipEmbed =
    filters.tier && filters.tier !== 'none'
      ? 'memberships!inner(tier, status)'
      : 'memberships(tier, status)';
  const select = `${LIST_COLUMNS}, ${membershipEmbed}, claimant:profiles!organizations_claimed_by_fkey(email)`;

  let query = admin.from('organizations').select(select, { count: 'exact' });

  if (filters.q) {
    const digits = einSearchDigits(filters.q);
    if (digits) query = query.like('ein', `${digits}%`);
    else {
      const text = likeText(filters.q);
      if (text) query = query.ilike('name', `%${text}%`);
    }
  }
  if (filters.claimed === 'yes') query = query.not('claimed_by', 'is', null);
  if (filters.claimed === 'no') query = query.is('claimed_by', null);
  if (filters.verified) query = query.eq('verified', filters.verified === 'yes');
  if (filters.featured) query = query.eq('featured', filters.featured === 'yes');
  if (filters.tier === 'none') query = query.filter('memberships', 'is', null);
  else if (filters.tier) query = query.eq('memberships.tier', filters.tier);
  if (filters.city) query = query.eq('city_normalized', filters.city);
  if (filters.cause) query = query.contains('cause_areas', [filters.cause]);

  const from = (filters.page - 1) * ADMIN_ORGANIZATIONS_PAGE_SIZE;
  const { data, error, count, status } = await query
    .order('name', { ascending: true })
    .order('ein', { ascending: true })
    .range(from, from + ADMIN_ORGANIZATIONS_PAGE_SIZE - 1);
  if (error) {
    // A page past the end is an empty page, not a failure.
    if (error.code === 'PGRST103' || status === 416) return { rows: [], total: 0 };
    throw new Error(`Could not list organizations: ${error.message}`);
  }

  const rows = ((data ?? []) as unknown as Array<Record<string, unknown>>).map((row) => {
    const membership = asSingle<Pick<Membership, 'tier' | 'status'>>(row.memberships);
    return {
      id: String(row.id),
      ein: String(row.ein),
      slug: String(row.slug),
      name: String(row.name),
      city_normalized: (row.city_normalized as string | null) ?? null,
      irs_status: String(row.irs_status),
      admin_hidden: Boolean(row.admin_hidden),
      merged_into: (row.merged_into as string | null) ?? null,
      verified: Boolean(row.verified),
      featured: Boolean(row.featured),
      featured_comped: Boolean(row.featured_comped),
      founding_partner: Boolean(row.founding_partner),
      donor_match_eligible: Boolean(row.donor_match_eligible),
      tier: membership?.tier ?? null,
      membershipStatus: membership?.status ?? null,
      claimedByEmail: embeddedEmail(row.claimant),
    };
  });
  return { rows, total: count ?? 0 };
}

/**
 * Why the public cannot see an organization, as one line for the admin ("Hidden: admin hide"), or
 * null while it is public. The same rule as isPublicOrganization in src/lib/data/shared.ts.
 */
export function hiddenText(org: {
  irs_status: string;
  admin_hidden: boolean;
  merged_into: string | null;
}): string | null {
  const reasons: string[] = [];
  if (org.merged_into) reasons.push('merged into another organization');
  else if (org.admin_hidden) reasons.push('admin hide');
  if (org.irs_status !== 'active') reasons.push(`IRS status ${org.irs_status}`);
  return reasons.length > 0 ? `Hidden: ${reasons.join(', ')}` : null;
}

/** Another organization named on the edit page: the one a merge went into, or one merged in. */
export interface OrganizationReference {
  id: string;
  ein: string;
  name: string;
}

export interface AdminOrganizationDetail {
  organization: Organization;
  membership: Membership | null;
  claimedByEmail: string | null;
  /** The organization this one was merged into, when it was the source of a merge. */
  mergedInto: OrganizationReference | null;
  /** The organizations merged into this one, by name. */
  mergedFrom: OrganizationReference[];
}

const REFERENCE_COLUMNS = 'id, ein, name';

export async function getOrganizationDetail(
  admin: AdminSupabaseClient,
  id: string,
): Promise<AdminOrganizationDetail | null> {
  const { data, error } = await admin.from('organizations').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(`Could not read the organization: ${error.message}`);
  if (!data) return null;
  const organization = data as Organization;

  const membershipRead = await admin.from('memberships').select('*').eq('org_id', id).maybeSingle();
  if (membershipRead.error) {
    throw new Error(`Could not read the membership: ${membershipRead.error.message}`);
  }

  let claimedByEmail: string | null = null;
  if (organization.claimed_by) {
    const profile = await admin
      .from('profiles')
      .select('email')
      .eq('id', organization.claimed_by)
      .maybeSingle();
    if (profile.error) throw new Error(`Could not read the claimant: ${profile.error.message}`);
    claimedByEmail = profile.data?.email ?? null;
  }

  let mergedInto: OrganizationReference | null = null;
  if (organization.merged_into) {
    const target = await admin
      .from('organizations')
      .select(REFERENCE_COLUMNS)
      .eq('id', organization.merged_into)
      .maybeSingle();
    if (target.error) {
      throw new Error(
        `Could not read the organization it was merged into: ${target.error.message}`,
      );
    }
    mergedInto = (target.data as OrganizationReference | null) ?? null;
  }

  const sources = await admin
    .from('organizations')
    .select(REFERENCE_COLUMNS)
    .eq('merged_into', id)
    .order('name', { ascending: true })
    .order('ein', { ascending: true });
  if (sources.error) {
    throw new Error(`Could not read the organizations merged into it: ${sources.error.message}`);
  }

  return {
    organization,
    membership: (membershipRead.data as Membership | null) ?? null,
    claimedByEmail,
    mergedInto,
    mergedFrom: (sources.data ?? []) as OrganizationReference[],
  };
}

const httpUrl = (label: string) =>
  z
    .string()
    .trim()
    .max(500, `${label} must be 500 characters or fewer.`)
    .refine((value) => {
      if (value === '') return true;
      try {
        const url = new URL(value);
        return url.protocol === 'https:' || url.protocol === 'http:';
      } catch {
        return false;
      }
    }, `${label} must start with https:// or http://.`)
    .transform((value) => (value === '' ? null : value));

/**
 * The inline edit form (SPEC 5.12). Checkbox groups arrive as lists, flags as booleans. The IRS
 * status is not here: it is the IRS word, read only in the admin. admin_hidden is the hide.
 */
export const organizationEditSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, 'Enter the organization name.')
    .max(200, 'Keep the name to 200 characters or fewer.'),
  mission: z
    .string()
    .trim()
    .max(2000, 'Keep the mission to 2,000 characters or fewer.')
    .transform((value) => (value === '' ? null : value)),
  // A browser sends a textarea's line breaks as CRLF and stored text uses LF. Left alone, saving
  // the form for any reason would change a filed description and clear its source line, and
  // CRLF pairs would count against the limit, so line breaks are settled before the length check.
  description: z
    .string()
    .transform((value) => value.replace(/\r\n?/g, '\n').trim())
    .pipe(z.string().max(DESCRIPTION_MAX, 'Keep the description to 10,000 characters or fewer.'))
    .transform((value) => (value === '' ? null : value)),
  website: httpUrl('The website'),
  donate_url: httpUrl('The donate link'),
  cause_areas: z.array(
    z.enum(CAUSE_KEYS as unknown as [string, ...string[]], {
      message: 'Choose cause areas from the list.',
    }),
  ),
  // CITY_OPTIONS in the form, plus any place a member already saved, so an edit never drops one.
  cities_served: z
    .array(z.string().trim().min(1).max(100, 'Keep each city to 100 characters or fewer.'))
    .transform((cities) => [...new Set(cities)]),
  countywide: z.boolean(),
  donor_match_eligible: z.boolean(),
  featured_comped: z.boolean(),
  founding_partner: z.boolean(),
  admin_hidden: z.boolean(),
});

export type OrganizationEditValues = z.output<typeof organizationEditSchema>;

/** The row edit in the Organizations table (SPEC 5.12 "inline edit"): the flags and the hide. */
export const organizationQuickEditSchema = z.object({
  donor_match_eligible: z.boolean(),
  featured_comped: z.boolean(),
  founding_partner: z.boolean(),
  admin_hidden: z.boolean(),
});

export type OrganizationQuickEditValues = z.output<typeof organizationQuickEditSchema>;

/** The columns a save may change: the edit form's, or the row edit's. */
export type OrganizationChanges = Partial<OrganizationEditValues>;

export interface OrganizationSaveOutcome {
  /** organizations.featured after the recompute, or null when it could not be read. */
  featured: boolean | null;
  /** What else the save did, for the admin. */
  notes: string[];
  /** Steps after the save that failed. The organization itself was saved. */
  warnings: string[];
}

interface CurrentOrganization {
  id: string;
  irs_status: string;
  admin_hidden: boolean;
  merged_into: string | null;
  founding_partner: boolean;
}

/**
 * Save an admin edit (SPEC 5.12, 8.2), then do what follows from it:
 * - Hide and Unhide set admin_hidden and never touch irs_status. Unhiding the source of a merge
 *   also clears merged_into, since only a hidden organization is ever merged into another; what
 *   the merge moved stays where it went;
 * - a new founding partner without a membership gets the comped founding membership, so it can
 *   post News (src/lib/admin/memberships.ts);
 * - organizations.featured is derived again with reconcile_featured, never set by hand.
 * Returns null when the organization does not exist. Throws when the save itself fails.
 */
export async function saveOrganizationChanges(
  admin: AdminSupabaseClient,
  id: string,
  edits: OrganizationChanges,
): Promise<OrganizationSaveOutcome | null> {
  const read = await admin
    .from('organizations')
    .select('id, irs_status, admin_hidden, merged_into, founding_partner')
    .eq('id', id)
    .maybeSingle();
  if (read.error) throw new Error(`Could not read the organization: ${read.error.message}`);
  const current = read.data as CurrentOrganization | null;
  if (!current) return null;

  const unmerging = edits.admin_hidden === false && current.merged_into !== null;
  const changes: OrganizationChanges & { merged_into?: null } = unmerging
    ? { ...edits, merged_into: null }
    : { ...edits };

  const { error } = await admin.from('organizations').update(changes).eq('id', id);
  if (error) throw new Error(error.message);

  const notes: string[] = [];
  const warnings: string[] = [];

  if (edits.admin_hidden === true && !current.admin_hidden) {
    notes.push(
      'Hidden from the Directory, News and Donor Match. The IRS refresh never undoes an admin hide.',
    );
  }
  if (edits.admin_hidden === false && current.admin_hidden) {
    notes.push(
      unmerging
        ? 'Shown again, and no longer recorded as merged. What the merge moved stays with the other organization.'
        : 'The admin hide is removed.',
    );
    if (current.irs_status !== 'active') {
      notes.push(
        `It stays hidden while the IRS lists it as ${current.irs_status}. The IRS refresh decides that.`,
      );
    }
  }

  if (changes.founding_partner === true && !current.founding_partner) {
    try {
      const founding = await ensureFoundingMembership(admin, id);
      notes.push(
        founding.created
          ? 'A comped founding membership was created, so it can post News.'
          : `It keeps its membership (${membershipText(founding.existing)}).`,
      );
    } catch (membershipError) {
      warnings.push(errorMessage(membershipError));
    }
  }

  // organizations.featured is derived, never set by hand (SPEC 8.2): reconcile_featured() turns the
  // comp, founding partner status and any Featured add-on into the flag. The nightly cron runs it
  // too; calling it here makes the change show at once.
  const reconciled = await admin.rpc('reconcile_featured');
  if (reconciled.error) {
    warnings.push(
      `Featured was not recomputed: ${reconciled.error.message}. The nightly job will catch up.`,
    );
    return { featured: null, notes, warnings };
  }
  const after = await admin.from('organizations').select('featured').eq('id', id).maybeSingle();
  const featured = after.error ? null : (after.data?.featured ?? null);
  return { featured, notes, warnings };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
