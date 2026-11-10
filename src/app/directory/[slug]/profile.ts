// Pure helpers for an organization profile (SPEC 5.5): safe outbound links, the logo URL, the
// verification date, the metadata description, the source captions and the JSON-LD.

import { site } from '@/config/site';
import { formatEin } from '@/lib/data/format';
import type { Organization } from '@/lib/supabase/types';

import { bmfCaption } from '../copy';

/** The public storage bucket member logos live in (supabase/migrations, storage). */
export const LOGOS_BUCKET = 'logos';

const DESCRIPTION_LIMIT = 160;

/**
 * An http(s) address to link out to, or null. Member-edited values can be anything, so only a
 * web address is ever put in an href; a bare domain ("example.org") gets https.
 */
export function safeExternalUrl(value: string | null | undefined): string | null {
  const raw = (value ?? '').trim();
  if (!raw || /\s/.test(raw)) return null;
  const candidate = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
  try {
    const url = new URL(candidate);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    if (!url.hostname.includes('.')) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/** The address shown as the link text: the host and path without the scheme or a trailing slash. */
export function displayUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '');
}

export interface LogoUrlOptions {
  /**
   * The organization's updated_at, added as ?v= so the address changes when the profile is saved.
   * A replacement logo of the same type is uploaded to the same path with an hour's cache
   * (src/components/dashboard/logo-upload.ts), so without it browsers and the storage CDN could
   * show the old logo for up to an hour. The dashboard versions its preview the same way.
   */
  version?: string | null;
  /** The Supabase project URL. Defaults to NEXT_PUBLIC_SUPABASE_URL. */
  supabaseUrl?: string | null;
}

/**
 * The public URL of an uploaded logo in the logos bucket, or null when there is no logo or no
 * Supabase project to serve it from (preview mode). logo_path is the object's path inside the
 * bucket ("<org_id>/logo.png"); a leading "logos/" is tolerated.
 */
export function logoUrl(
  logoPath: string | null | undefined,
  { version, supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL }: LogoUrlOptions = {},
): string | null {
  const base = (supabaseUrl ?? '').trim().replace(/\/+$/, '');
  const objectPath = (logoPath ?? '')
    .trim()
    .replace(/^\/+/, '')
    .replace(new RegExp(`^${LOGOS_BUCKET}/`), '');
  if (!base || !objectPath || /^[a-z]+:/i.test(objectPath)) return null;
  const encoded = objectPath
    .split('/')
    .filter(Boolean)
    .map((segment) => encodeURIComponent(segment))
    .join('/');
  const url = `${base}/storage/v1/object/public/${LOGOS_BUCKET}/${encoded}`;
  const stamp = (version ?? '').trim();
  return stamp ? `${url}?v=${encodeURIComponent(stamp)}` : url;
}

/**
 * When the organization's claim was approved. organizations.verified_at arrives with the claims
 * unit's migration; until a row carries it this is null and the profile shows the line undated.
 */
export function verifiedAtOf(org: Organization): string | null {
  const value = (org as Organization & { verified_at?: unknown }).verified_at;
  return typeof value === 'string' && value.trim() !== '' ? value : null;
}

/** The place a profile names: the Directory city, else the county. */
export function placeOf(org: Pick<Organization, 'city_normalized'>): string {
  return org.city_normalized ?? 'Ventura County';
}

/** The meta description: the mission, trimmed at a word, or "<name>, a nonprofit in <city>." */
export function profileDescription(org: Organization): string {
  const mission = (org.mission ?? '').replace(/\s+/g, ' ').trim();
  if (!mission) return `${org.name}, a nonprofit in ${placeOf(org)}.`;
  if (mission.length <= DESCRIPTION_LIMIT) return mission;
  const cut = mission.slice(0, DESCRIPTION_LIMIT - 1);
  const atWord = cut.slice(0, Math.max(cut.lastIndexOf(' '), 0)) || cut;
  return `${atWord.replace(/[\s,;:.]+$/, '')}…`;
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "June 2024" from a YYYYMM tax period, or null. */
export function taxPeriodLabel(period: string | null | undefined): string | null {
  const match = /^(\d{4})(\d{2})$/.exec((period ?? '').trim());
  if (!match) return null;
  const month = MONTHS[Number(match[2]) - 1];
  return month ? `${month} ${match[1]}` : null;
}

/**
 * The caption under a profile's figures (revenue band, founding year, EIN): the IRS file, and
 * ProPublica when the enrichment replaced the IRS revenue with a newer return.
 */
export function profileSourceCaption(
  org: Pick<Organization, 'revenue_source' | 'revenue_tax_period'>,
  asOf: string | null | undefined,
): string {
  const base = bmfCaption(asOf);
  if (org.revenue_source !== 'propublica') return base;
  const period = taxPeriodLabel(org.revenue_tax_period);
  const revenue = period
    ? `Revenue: ProPublica Nonprofit Explorer, return for the tax period ending ${period}.`
    : 'Revenue: ProPublica Nonprofit Explorer.';
  return `${base} ${revenue}`;
}

/**
 * The line under a profile's mission and description (SPEC 7.6): the form and tax year the text
 * came from, or null. A database without the source columns reads as no line. A label counts only
 * beside text the page shows, and when the two texts share a label it is named once. When both
 * texts show and only one is as filed, the line names that one, so words a person wrote are never
 * credited to a filing.
 */
export function profileFilingCaption(
  org: Pick<Organization, 'mission' | 'description' | 'mission_source' | 'description_source'>,
): string | null {
  const shown = [
    { noun: 'mission', text: org.mission, source: org.mission_source },
    { noun: 'description', text: org.description, source: org.description_source },
  ].filter(({ text }) => text?.trim());
  const filed = shown.flatMap(({ noun, source }) =>
    source?.trim() ? [{ noun, label: source.trim() }] : [],
  );
  const [first] = filed;
  if (!first) return null;
  if (filed.length < shown.length) {
    return `Source for the ${first.noun}: IRS ${first.label}, as filed by this organization.`;
  }
  const sources = [...new Set(filed.map(({ label }) => label))]
    .map((label) => `IRS ${label}`)
    .join(', and ');
  return `Source: ${sources}, as filed by this organization.`;
}

/**
 * The line under the Donate button when the import found the link (SPEC 7.6), or null. Only the
 * link's origin is read, so https://paypal.com@elsewhere.example names where it really goes.
 */
export function profileDonateNote(
  org: Pick<Organization, 'donate_url' | 'donate_url_source'>,
): string | null {
  const link = safeExternalUrl(org.donate_url);
  if (!link || !org.donate_url_source?.trim()) return null;
  const host = displayUrl(new URL(link).origin);
  return `We found this Donate link on the organization's website. It opens ${host}.`;
}

/** The profile's absolute URL, which is also its identifier in the JSON-LD. */
export function profileUrl(slug: string, origin: string = site.url): string {
  return `${origin.replace(/\/+$/, '')}/directory/${encodeURIComponent(slug)}`;
}

type JsonLdValue = string | { [key: string]: JsonLdValue };

/** The schema.org Organization for a profile (SPEC 5.5, 10): name, url, address, taxID. */
export function organizationJsonLd(
  org: Organization,
  origin: string = site.url,
): Record<string, JsonLdValue> {
  const address: Record<string, JsonLdValue> = { '@type': 'PostalAddress' };
  if (org.street) address.streetAddress = org.street;
  const locality = org.city ?? org.city_normalized;
  if (locality) address.addressLocality = locality;
  address.addressRegion = 'CA';
  if (org.zip) address.postalCode = org.zip;
  address.addressCountry = 'US';

  const website = safeExternalUrl(org.website);
  const id = profileUrl(org.slug, origin);
  const jsonLd: Record<string, JsonLdValue> = {
    '@context': 'https://schema.org',
    '@type': 'Organization',
    '@id': id,
    name: org.name,
  };
  if (website) jsonLd.url = website;
  jsonLd.address = address;
  jsonLd.taxID = formatEin(org.ein);
  jsonLd.identifier = id;
  return jsonLd;
}

/**
 * JSON for a script element. Every "<" is escaped, so a name such as "</script>" cannot close the
 * element.
 */
export function serializeJsonLd(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
}
