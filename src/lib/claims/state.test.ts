import { describe, expect, it } from 'vitest';

import { DISPUTE_NOTE } from './validate';
import {
  claimPageState,
  domainPath,
  isHiddenFromClaims,
  type ClaimOrganization,
  type ClaimViewer,
  type ViewerClaim,
} from './state';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';

const ORG: ClaimOrganization = {
  id: '22222222-2222-4222-8222-222222222222',
  slug: 'ventura-food-share-ventura',
  name: 'Ventura Food Share',
  ein: '770000001',
  city_normalized: 'Ventura',
  website: 'https://www.venturafoodshare.org',
  claimed_by: null,
  verified: false,
};

function viewer(overrides: Partial<Extract<ClaimViewer, { kind: 'signed_in' }>> = {}) {
  return {
    kind: 'signed_in' as const,
    userId: USER,
    email: 'jane@venturafoodshare.org',
    emailConfirmed: true,
    fullName: 'Jane Doe',
    role: 'donor' as const,
    orgId: null,
    claims: [],
    ...overrides,
  };
}

function claim(overrides: Partial<ViewerClaim>): ViewerClaim {
  return {
    id: '44444444-4444-4444-8444-444444444444',
    status: 'pending',
    method: 'document',
    note: null,
    created_at: '2026-10-27T17:00:00.000Z',
    ...overrides,
  };
}

describe('claimPageState', () => {
  it('asks a signed-out person to sign in, and says when sign-in is not set up', () => {
    expect(claimPageState(ORG, { kind: 'signed_out' })).toEqual({
      kind: 'signed_out',
      preview: false,
    });
    expect(claimPageState(ORG, { kind: 'not_configured' })).toEqual({
      kind: 'signed_out',
      preview: true,
    });
  });

  it('offers the domain path when the email matches the website', () => {
    expect(claimPageState(ORG, viewer())).toEqual({
      kind: 'open',
      dispute: false,
      domain: { available: true, domain: 'venturafoodshare.org' },
      lastRejected: null,
    });
  });

  it('offers only the document path on a mismatch or with no website', () => {
    const mismatch = claimPageState(ORG, viewer({ email: 'jane@gmail.com' }));
    expect(mismatch).toMatchObject({
      kind: 'open',
      domain: { available: false, reason: 'mismatch', websiteDomain: 'venturafoodshare.org' },
    });
    const noSite = claimPageState({ ...ORG, website: null }, viewer());
    expect(noSite).toMatchObject({
      kind: 'open',
      domain: { available: false, reason: 'no_website' },
    });
    const shared = claimPageState({ ...ORG, website: 'facebook.com/venturafoodshare' }, viewer());
    expect(shared).toMatchObject({ domain: { available: false, reason: 'shared_website' } });
    for (const website of ['https://ventura.nationalcharity.org', 'https://www.parks.ca.gov/x']) {
      expect(claimPageState({ ...ORG, website }, viewer())).toMatchObject({
        domain: { available: false, reason: 'shared_website', websiteDomain: null },
      });
    }
  });

  it('marks a claim on an organization someone else holds as a dispute', () => {
    expect(claimPageState({ ...ORG, claimed_by: OTHER, verified: true }, viewer())).toMatchObject({
      kind: 'open',
      dispute: true,
      domain: { available: true },
    });
  });

  it('shows the pending claim instead of the forms', () => {
    const state = claimPageState(ORG, viewer({ claims: [claim({ status: 'pending' })] }));
    expect(state).toMatchObject({ kind: 'pending', dispute: false });
    const dispute = claimPageState(
      ORG,
      viewer({ claims: [claim({ status: 'pending', note: DISPUTE_NOTE })] }),
    );
    expect(dispute).toMatchObject({ kind: 'pending', dispute: true });
  });

  it('recognizes the owner, someone with another organization and a superseded approval', () => {
    expect(claimPageState({ ...ORG, claimed_by: USER }, viewer())).toEqual({
      kind: 'owner',
      membership: false,
    });
    expect(claimPageState(ORG, viewer({ orgId: ORG.id, role: 'member' }))).toEqual({
      kind: 'owner',
      membership: false,
    });
    expect(
      claimPageState(ORG, viewer({ orgId: ORG.id, role: 'member', membership: true })),
    ).toEqual({ kind: 'owner', membership: true });
    expect(claimPageState(ORG, viewer({ orgId: OTHER, role: 'member' }))).toEqual({
      kind: 'other_org',
    });
    // After a dispute is approved against them, the old holder is detached (org_id null) and
    // their approved claim remains: the page says the profile moved on.
    expect(
      claimPageState(
        { ...ORG, claimed_by: OTHER },
        viewer({ claims: [claim({ status: 'approved' })] }),
      ),
    ).toMatchObject({ kind: 'superseded' });
  });

  it('lets a person claim again after a rejection', () => {
    const rejected = claim({ status: 'rejected' });
    expect(claimPageState(ORG, viewer({ claims: [rejected] }))).toMatchObject({
      kind: 'open',
      lastRejected: rejected,
    });
  });
});

describe('domainPath', () => {
  it('needs a confirmed email', () => {
    expect(domainPath(ORG.website, 'jane@venturafoodshare.org', false)).toMatchObject({
      available: false,
      reason: 'unconfirmed_email',
    });
    expect(domainPath(ORG.website, null, true)).toMatchObject({
      available: false,
      reason: 'no_email',
    });
  });
});

describe('isHiddenFromClaims', () => {
  it('closes claims only on a profile an admin hid or merged', () => {
    expect(isHiddenFromClaims({ ...ORG, admin_hidden: true })).toBe(true);
    expect(isHiddenFromClaims({ ...ORG, admin_hidden: false })).toBe(false);
    // A read that leaves the column out has already dropped hidden rows.
    expect(isHiddenFromClaims(ORG)).toBe(false);
  });
});
