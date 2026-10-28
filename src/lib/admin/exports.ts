// The two admin exports (SPEC 5.12): Prospects (every organization that has not verified a
// profile, for loading into the Notion CRM) and members (every organization with a memberships
// row). Rows are read with the service role client in pages of EXPORT_PAGE_SIZE and written as
// they arrive. The route handlers in src/app/admin/exports gate them behind requireAdmin.

import 'server-only';

import { site } from '@/config/site';
import { causeLabel } from '@/data/cause-areas';
import { formatEin } from '@/lib/irs/normalize';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';

import { isoDateInCounty, type CsvValue } from './csv';
import { asSingle } from './rows';

export const EXPORT_PAGE_SIZE = 1000;

export const PROSPECTS_HEADER = [
  'ein',
  'name',
  'city',
  'website',
  'phone',
  'revenue_band',
  'cause_areas',
  'profile_url',
  'claim_url',
] as const;

export const MEMBERS_HEADER = [
  'ein',
  'name',
  'tier',
  'status',
  'renewal_date',
  'featured',
  'claimed_by_email',
] as const;

/** The organizations columns the Prospects export reads. */
export interface ProspectSource {
  ein: string;
  name: string;
  slug: string;
  city_normalized: string | null;
  website: string | null;
  phone: string | null;
  revenue_band: string | null;
  cause_areas: string[] | null;
}

const PROSPECT_SELECT =
  'ein, name, slug, city_normalized, website, phone, revenue_band, cause_areas' as const;

/** The public profile and claim links for a slug, on the site's own origin. */
export function profileUrl(slug: string): string {
  return `${site.url}/directory/${slug}`;
}

export function claimUrl(slug: string): string {
  return `${site.url}/claim/${slug}`;
}

/** One Prospects row, in PROSPECTS_HEADER order. Cause areas are labels joined by ";". */
export function prospectRow(org: ProspectSource): CsvValue[] {
  return [
    formatEin(org.ein),
    org.name,
    org.city_normalized,
    org.website,
    org.phone,
    org.revenue_band,
    (org.cause_areas ?? []).map(causeLabel).join(';'),
    profileUrl(org.slug),
    claimUrl(org.slug),
  ];
}

/**
 * Every organization with verified false, by EIN, a page at a time. Only public organizations are
 * listed (active and not hidden by an admin, as isPublicOrganization says): a revoked, dropped,
 * hidden or merged organization has no public profile, so its profile and claim links would not
 * open.
 */
export async function readProspectPage(
  admin: AdminSupabaseClient,
  page: number,
): Promise<ProspectSource[]> {
  const from = page * EXPORT_PAGE_SIZE;
  const { data, error } = await admin
    .from('organizations')
    .select(PROSPECT_SELECT)
    .eq('verified', false)
    .eq('irs_status', 'active')
    .eq('admin_hidden', false)
    .order('ein', { ascending: true })
    .range(from, from + EXPORT_PAGE_SIZE - 1);
  if (error)
    throw new Error(`Could not read organizations for the Prospects export: ${error.message}`);
  return (data ?? []) as ProspectSource[];
}

/**
 * The Prospects rows, starting from a first page the route has already read (so a failing
 * database answers with an error status instead of a broken download).
 */
export async function* prospectRows(
  admin: AdminSupabaseClient,
  firstPage: ProspectSource[],
): AsyncGenerator<CsvValue[]> {
  let rows = firstPage;
  let page = 0;
  while (rows.length > 0) {
    for (const org of rows) yield prospectRow(org);
    if (rows.length < EXPORT_PAGE_SIZE) return;
    page += 1;
    rows = await readProspectPage(admin, page);
  }
}

/** A memberships row with its organization, as the members export reads it. */
export interface MemberSource {
  tier: string;
  status: string;
  current_period_end: string | null;
  organization: {
    ein: string;
    name: string;
    featured: boolean;
    claimed_by: string | null;
  } | null;
}

const MEMBER_SELECT =
  'org_id, tier, status, current_period_end, organizations(ein, name, featured, claimed_by)' as const;

/** One members row, in MEMBERS_HEADER order. */
export function memberRow(member: MemberSource, claimedByEmail: string | null): CsvValue[] {
  const renewal = member.current_period_end ? new Date(member.current_period_end) : null;
  return [
    member.organization ? formatEin(member.organization.ein) : '',
    member.organization?.name ?? '',
    member.tier,
    member.status,
    renewal && !Number.isNaN(renewal.getTime()) ? isoDateInCounty(renewal) : '',
    member.organization ? member.organization.featured : '',
    claimedByEmail,
  ];
}

/**
 * Every memberships row with its organization and the email of the person who claimed it, sorted
 * by organization name. Membership counts are small (one row per paying or comped organization),
 * so the rows are read before the download starts.
 */
export async function readMembers(
  admin: AdminSupabaseClient,
): Promise<Array<{ member: MemberSource; email: string | null }>> {
  const members: MemberSource[] = [];
  for (let page = 0; ; page += 1) {
    const from = page * EXPORT_PAGE_SIZE;
    const { data, error } = await admin
      .from('memberships')
      .select(MEMBER_SELECT)
      .order('org_id', { ascending: true })
      .range(from, from + EXPORT_PAGE_SIZE - 1);
    if (error)
      throw new Error(`Could not read memberships for the members export: ${error.message}`);
    const rows = (data ?? []) as unknown as Array<Record<string, unknown>>;
    for (const row of rows) {
      members.push({
        tier: String(row.tier ?? ''),
        status: String(row.status ?? ''),
        current_period_end:
          typeof row.current_period_end === 'string' ? row.current_period_end : null,
        organization: asSingle<MemberSource['organization']>(row.organizations),
      });
    }
    if (rows.length < EXPORT_PAGE_SIZE) break;
  }

  const claimants = [
    ...new Set(
      members
        .map((member) => member.organization?.claimed_by)
        .filter((id): id is string => typeof id === 'string' && id.length > 0),
    ),
  ];
  const emails = new Map<string, string | null>();
  for (let i = 0; i < claimants.length; i += 100) {
    const ids = claimants.slice(i, i + 100);
    const { data, error } = await admin.from('profiles').select('id, email').in('id', ids);
    if (error)
      throw new Error(`Could not read member emails for the members export: ${error.message}`);
    for (const profile of data ?? []) emails.set(profile.id, profile.email);
  }

  return members
    .map((member) => ({
      member,
      email: member.organization?.claimed_by
        ? (emails.get(member.organization.claimed_by) ?? null)
        : null,
    }))
    .sort((a, b) =>
      (a.member.organization?.name ?? '').localeCompare(b.member.organization?.name ?? ''),
    );
}
