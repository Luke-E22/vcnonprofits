// Organizations in the admin (SPEC 4, 5.12, 8.2): the list filters, the list and row reads on the
// service role client, the edit and row edit schemas, and the save every edit goes through. Every
// organization is listed, hidden ones included, so an admin can find and restore a revoked or
// merged row.

import 'server-only';

import { z } from 'zod';

import { CAUSE_KEYS } from '@/data/cause-areas';
import { CITIES, POSTAL_PLACE_NAMES } from '@/data/cities';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import {
  IRS_STATUSES,
  MEMBERSHIP_TIERS,
  type Membership,
  type Organization,
} from '@/lib/supabase/types';

import { clearHide, readHide, recordHide, type AdminHide } from './hides';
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
  'id, ein, slug, name, city_normalized, irs_status, verified, featured, featured_comped, founding_partner, donor_match_eligible, claimed_by';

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

export interface AdminOrganizationDetail {
  organization: Organization;
  membership: Membership | null;
  claimedByEmail: string | null;
  /** The admin hide or merge on record, if any (src/lib/admin/hides.ts). */
  hide: AdminHide | null;
}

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

  return {
    organization,
    membership: (membershipRead.data as Membership | null) ?? null,
    claimedByEmail,
    hide: await readHide(admin, id),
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

/** The inline edit form (SPEC 5.12). Checkbox groups arrive as lists, flags as booleans. */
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
  irs_status: z.enum(IRS_STATUSES, { message: 'Choose an IRS status.' }),
});

export type OrganizationEditValues = z.output<typeof organizationEditSchema>;

/** The row edit in the Organizations table (SPEC 5.12 "inline edit"): the flags and hiding. */
export const organizationQuickEditSchema = z.object({
  donor_match_eligible: z.boolean(),
  featured_comped: z.boolean(),
  founding_partner: z.boolean(),
  hidden: z.boolean(),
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
  ein: string;
  name: string;
  irs_status: string;
  founding_partner: boolean;
}

/**
 * Save an admin edit (SPEC 5.12, 8.2), then do what follows from it:
 * - an IRS status change records or clears the admin hide, so the monthly refresh cannot quietly
 *   undo it (src/lib/admin/hides.ts);
 * - a new founding partner without a membership gets the comped founding membership, so it can
 *   post News (src/lib/admin/memberships.ts);
 * - organizations.featured is derived again with reconcile_featured, never set by hand.
 * Returns null when the organization does not exist. Throws when the save itself fails.
 */
export async function saveOrganizationChanges(
  admin: AdminSupabaseClient,
  id: string,
  edits: OrganizationChanges,
  options: {
    /** The row edit's Hidden box: hide an active organization, or show a hidden one. */
    hidden?: boolean;
    now?: Date;
  } = {},
): Promise<OrganizationSaveOutcome | null> {
  const now = options.now ?? new Date();
  const read = await admin
    .from('organizations')
    .select('id, ein, name, irs_status, founding_partner')
    .eq('id', id)
    .maybeSingle();
  if (read.error) throw new Error(`Could not read the organization: ${read.error.message}`);
  const current = read.data as CurrentOrganization | null;
  if (!current) return null;

  const changes: OrganizationChanges = { ...edits };
  if (options.hidden === true && current.irs_status === 'active') changes.irs_status = 'unknown';
  if (options.hidden === false && current.irs_status !== 'active') changes.irs_status = 'active';

  const { error } = await admin.from('organizations').update(changes).eq('id', id);
  if (error) throw new Error(error.message);

  const notes: string[] = [];
  const warnings: string[] = [];

  const status = changes.irs_status;
  if (status !== undefined && status !== current.irs_status) {
    try {
      if (status === 'active') {
        await clearHide(admin, id);
      } else {
        const existing = await readHide(admin, id);
        await recordHide(admin, {
          orgId: id,
          ein: current.ein,
          name: changes.name ?? current.name,
          reason: existing?.reason ?? 'hidden',
          irsStatus: status,
          targetEin: existing?.targetEin ?? null,
          at: existing?.at ?? now.toISOString(),
        });
        notes.push(
          'Hidden from the Directory and Donor Match. The Data screen puts it back if the IRS refresh shows it again.',
        );
      }
    } catch (hideError) {
      warnings.push(
        status === 'active'
          ? `The old hide record was not cleared: ${errorMessage(hideError)}`
          : `The hide was not recorded, so the next IRS refresh may show it again: ${errorMessage(hideError)}`,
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
