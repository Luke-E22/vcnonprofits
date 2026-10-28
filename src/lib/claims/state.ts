// What the claim page shows a person for one organization (SPEC 5.10), as a pure function of the
// organization and who is looking. The page renders it and the server actions check it again
// before writing, so a form posted from a stale page cannot do what the page would not offer.

import type { ClaimMethod, ClaimStatus, Organization, ProfileRole } from '@/lib/supabase/types';

import { emailDomain, registrableDomain, websiteDomain } from './domain';
import { DISPUTE_NOTE } from './validate';

/**
 * The organization fields the claim flow reads. admin_hidden is optional so a read that leaves it
 * out (the public reads already drop hidden rows) still fits; isHiddenFromClaims treats it as
 * shown.
 */
export type ClaimOrganization = Pick<
  Organization,
  'id' | 'slug' | 'name' | 'ein' | 'city_normalized' | 'website' | 'claimed_by' | 'verified'
> &
  Partial<Pick<Organization, 'admin_hidden'>>;

/**
 * True when an admin has hidden the organization or merged it into another (admin_hidden). Its
 * profile is not public, and no claim on it goes ahead: not from the claim page, not by email
 * domain, not from the admin queue.
 */
export function isHiddenFromClaims(org: Pick<ClaimOrganization, 'admin_hidden'>): boolean {
  return org.admin_hidden === true;
}

/** One of the viewer's own claims on this organization. */
export interface ViewerClaim {
  id: string;
  status: ClaimStatus;
  method: ClaimMethod;
  note: string | null;
  created_at: string;
}

/** Who is looking at the claim page. */
export type ClaimViewer =
  | { kind: 'not_configured' }
  | { kind: 'signed_out' }
  | {
      kind: 'signed_in';
      userId: string;
      /** From the verified auth user, never profiles.email. */
      email: string | null;
      /** False when the auth user has no confirmed email (a magic link sign-in always has one). */
      emailConfirmed: boolean;
      fullName: string | null;
      role: ProfileRole | null;
      /** The organization the profile already manages, if any. */
      orgId: string | null;
      /**
       * True when this organization holds a membership that is not canceled. Read only for the
       * organization the viewer manages (memberships are an own-organization read), so false or
       * absent for everyone else.
       */
      membership?: boolean;
      /** The viewer's claims on this organization, newest first. */
      claims: ViewerClaim[];
    };

export type DomainPathUnavailable =
  /** No website on file, or one that is not a web address. */
  | 'no_website'
  /**
   * The website cannot stand for the organization alone: a shared host (a site builder or a
   * social profile), a government or school name, or a subdomain of someone else's domain.
   */
  | 'shared_website'
  | 'no_email'
  | 'mismatch'
  | 'unconfirmed_email';

export type DomainPath =
  | { available: true; domain: string }
  | {
      available: false;
      reason: DomainPathUnavailable;
      /** The website's domain, null when there is none or it cannot stand for the organization. */
      websiteDomain: string | null;
      emailDomain: string | null;
    };

export type ClaimPageState =
  /** Not signed in, or sign-in is not set up (preview): explain both paths and ask to sign in. */
  | { kind: 'signed_out'; preview: boolean }
  /**
   * The viewer already manages this profile. membership is false until the organization joins, so
   * the page offers membership right after approval (SPEC 5.10).
   */
  | { kind: 'owner'; membership: boolean }
  /** The viewer's account manages another organization; one account manages one. */
  | { kind: 'other_org' }
  /** The viewer has a pending claim here. */
  | { kind: 'pending'; claim: ViewerClaim; dispute: boolean }
  /** The viewer's claim was approved, but the profile has since moved to someone else. */
  | { kind: 'superseded'; claim: ViewerClaim }
  /** The viewer may claim. dispute is true when someone else already holds the profile. */
  | { kind: 'open'; dispute: boolean; domain: DomainPath; lastRejected: ViewerClaim | null };

/** Whether the email domain path is open for this person and this organization. */
export function domainPath(
  website: string | null | undefined,
  email: string | null | undefined,
  emailConfirmed: boolean,
): DomainPath {
  const site = websiteDomain(website);
  const mail = emailDomain(email);
  if (!site) {
    const reason = registrableDomain(website) ? 'shared_website' : 'no_website';
    return { available: false, reason, websiteDomain: null, emailDomain: mail };
  }
  if (!mail) {
    return { available: false, reason: 'no_email', websiteDomain: site, emailDomain: null };
  }
  if (site !== mail) {
    return { available: false, reason: 'mismatch', websiteDomain: site, emailDomain: mail };
  }
  if (!emailConfirmed) {
    return {
      available: false,
      reason: 'unconfirmed_email',
      websiteDomain: site,
      emailDomain: mail,
    };
  }
  return { available: true, domain: site };
}

function isDisputeNote(note: string | null): boolean {
  return Boolean(note && note.startsWith(DISPUTE_NOTE));
}

export function claimPageState(org: ClaimOrganization, viewer: ClaimViewer): ClaimPageState {
  if (viewer.kind === 'not_configured') return { kind: 'signed_out', preview: true };
  if (viewer.kind === 'signed_out') return { kind: 'signed_out', preview: false };

  if (org.claimed_by === viewer.userId || viewer.orgId === org.id) {
    return { kind: 'owner', membership: Boolean(viewer.membership) };
  }

  const claims = [...viewer.claims].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const pending = claims.find((claim) => claim.status === 'pending');
  if (pending) {
    return {
      kind: 'pending',
      claim: pending,
      dispute: isDisputeNote(pending.note) || Boolean(org.claimed_by),
    };
  }
  const approved = claims.find((claim) => claim.status === 'approved');
  if (approved) return { kind: 'superseded', claim: approved };

  if (viewer.orgId && viewer.orgId !== org.id) return { kind: 'other_org' };

  return {
    kind: 'open',
    dispute: Boolean(org.claimed_by),
    domain: domainPath(org.website, viewer.email, viewer.emailConfirmed),
    lastRejected: claims.find((claim) => claim.status === 'rejected') ?? null,
  };
}
