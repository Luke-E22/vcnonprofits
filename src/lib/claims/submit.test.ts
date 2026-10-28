import { beforeEach, describe, expect, it, vi } from 'vitest';

import {
  fakeDb,
  fakeRequestClient,
  type FakeCall,
  type FakeDbOptions,
  type Row,
} from './test-helpers';

vi.mock('server-only', () => ({}));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));

import { CLAIM_COPY } from './form-state';
import { submitDocumentClaim, submitDomainClaim, type ClaimDeps } from './submit';
import type { ClaimOrganization } from './state';
import { DISPUTE_NOTE } from './validate';

const USER = '11111111-1111-4111-8111-111111111111';
const OTHER = '33333333-3333-4333-8333-333333333333';
const ORG_ID = '22222222-2222-4222-8222-222222222222';
const NOW = new Date('2026-10-28T18:00:00.000Z');

const ORG: ClaimOrganization = {
  id: ORG_ID,
  slug: 'ventura-food-share-ventura',
  name: 'Ventura Food Share',
  ein: '770000001',
  city_normalized: 'Ventura',
  website: 'https://www.venturafoodshare.org',
  claimed_by: null,
  verified: false,
};

const USER_ROW: Row = {
  id: USER,
  email: 'jane@venturafoodshare.org',
  full_name: 'Jane Doe',
  role: 'donor',
  org_id: null,
};

function tables(org: Partial<ClaimOrganization> = {}, claims: Row[] = []) {
  return {
    // admin_hidden false is the column default (not null default false).
    organizations: [{ ...ORG, verified_at: null, admin_hidden: false, ...org }],
    profiles: [{ ...USER_ROW }],
    org_claims: claims,
  };
}

const send = vi.fn(async () => ({ sent: true as const, id: 'email' }));

function setup(options: {
  org?: Partial<ClaimOrganization>;
  email?: string;
  claims?: Row[];
  signedIn?: boolean;
  storedFiles?: Record<string, string[]>;
  withAdmin?: boolean;
  failOn?: FakeDbOptions['failOn'];
}) {
  const db = fakeDb(tables(options.org, options.claims), { failOn: options.failOn });
  const supabase = fakeRequestClient(db, {
    user:
      options.signedIn === false
        ? null
        : {
            id: USER,
            email: options.email ?? 'jane@venturafoodshare.org',
            email_confirmed_at: '2026-10-28T17:00:00Z',
          },
    storedFiles: options.storedFiles,
  });
  const deps: ClaimDeps = {
    supabase: supabase as never,
    admin: options.withAdmin === false ? null : (db as never),
    getOrganization: async (slug) =>
      slug === ORG.slug ? ({ ...ORG, ...options.org } as ClaimOrganization) : null,
    send,
    now: NOW,
  };
  return { db, supabase, deps };
}

function inserts(calls: FakeCall[]) {
  return calls.filter((call) => call.op === 'insert');
}

beforeEach(() => {
  send.mockClear();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('submitDomainClaim', () => {
  it('approves on a domain match: claim, organization, profile and the approval email', async () => {
    const { db, deps } = setup({});
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'approved',
      slug: ORG.slug,
    });

    // The pending row goes in as the person (RLS org_claims_own_insert); only the approval
    // needs the service role.
    expect(inserts(db.calls)).toEqual([
      expect.objectContaining({ table: 'org_claims', client: 'request' }),
    ]);
    expect(
      db.calls.filter((call) => call.op === 'update').every((call) => call.client === 'admin'),
    ).toBe(true);
    expect(db.tables.org_claims).toHaveLength(1);
    expect(db.tables.org_claims[0]).toMatchObject({
      org_id: ORG_ID,
      user_id: USER,
      method: 'email_domain',
      status: 'approved',
      reviewed_by: null,
      reviewed_at: NOW.toISOString(),
    });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: USER,
      verified: true,
      verified_at: NOW.toISOString(),
    });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'member', org_id: ORG_ID });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual([
      expect.objectContaining({
        to: 'jane@venturafoodshare.org',
        subject: 'Your claim for Ventura Food Share is approved',
      }),
    ]);
  });

  it('refuses a mismatch and writes nothing', async () => {
    const { db, deps } = setup({ email: 'jane@gmail.com' });
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toMatchObject({
      status: 'error',
      message: CLAIM_COPY.noDomainMatch,
    });
    expect(inserts(db.calls)).toHaveLength(0);
  });

  it('records a pending dispute when someone else holds the profile', async () => {
    const { db, deps } = setup({ org: { claimed_by: OTHER, verified: true } });
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'pending',
      dispute: true,
    });
    expect(db.tables.org_claims[0]).toMatchObject({
      status: 'pending',
      method: 'email_domain',
      note: DISPUTE_NOTE,
    });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: OTHER });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'We received your claim for Ventura Food Share' }),
    );
  });

  it('never trusts the form: an unknown slug, a signed-out person or a pending claim', async () => {
    const unknown = setup({});
    expect(await submitDomainClaim({ slug: 'some-other-org' }, unknown.deps)).toMatchObject({
      status: 'error',
      message: CLAIM_COPY.notFound,
    });
    expect(await submitDomainClaim({ slug: '../etc' }, unknown.deps)).toMatchObject({
      status: 'error',
    });

    const signedOut = setup({ signedIn: false });
    expect(await submitDomainClaim({ slug: ORG.slug }, signedOut.deps)).toMatchObject({
      status: 'error',
      message: CLAIM_COPY.signedOut,
    });

    const pending = setup({
      claims: [
        {
          id: '55555555-5555-4555-8555-555555555555',
          org_id: ORG_ID,
          user_id: USER,
          status: 'pending',
          method: 'document',
          note: null,
          created_at: '2026-10-27T00:00:00Z',
        },
      ],
    });
    expect(await submitDomainClaim({ slug: ORG.slug }, pending.deps)).toEqual({
      status: 'pending',
      dispute: false,
    });
    expect(inserts(pending.db.calls)).toHaveLength(0);
  });

  it('leaves the claim pending for an admin and the profile untouched when the approval fails', async () => {
    const { db, deps } = setup({
      failOn: (call) =>
        call.table === 'profiles' && call.op === 'update' ? { message: 'boom' } : null,
    });
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'pending',
      dispute: false,
    });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending', method: 'email_domain' });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: null,
      verified: false,
      verified_at: null,
    });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({ subject: 'We received your claim for Ventura Food Share' }),
    );
  });

  it('sends no claim received email when the failed approval could not be undone', async () => {
    let organizationUpdates = 0;
    const { deps } = setup({
      failOn: (call) => {
        if (call.table === 'profiles' && call.op === 'update') return { message: 'boom' };
        if (call.table === 'organizations' && call.op === 'update' && organizationUpdates++ > 0) {
          return { message: 'still down' };
        }
        return null;
      },
    });
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'pending',
      dispute: false,
    });
    expect(send).not.toHaveBeenCalled();
  });

  it('turns the claim into a dispute when the profile was claimed between the page and the click', async () => {
    const { db, deps } = setup({});
    // The page saw an unclaimed profile; the database now has someone else holding it.
    db.tables.organizations[0].claimed_by = OTHER;
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'pending',
      dispute: true,
    });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending', note: DISPUTE_NOTE });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: OTHER });
  });

  it('refuses a profile an admin hid or merged before reading anything else or writing', async () => {
    for (const org of [{ admin_hidden: true }, { admin_hidden: true, claimed_by: OTHER }]) {
      const { db, deps } = setup({ org });
      expect(await submitDomainClaim({ slug: ORG.slug }, deps), JSON.stringify(org)).toEqual({
        status: 'error',
        message: CLAIM_COPY.hidden,
        note: null,
      });
      expect(db.calls).toHaveLength(0);
    }
    expect(send).not.toHaveBeenCalled();

    // A listed profile (admin_hidden false) goes through as before.
    const listed = setup({ org: { admin_hidden: false } });
    expect(await submitDomainClaim({ slug: ORG.slug }, listed.deps)).toEqual({
      status: 'approved',
      slug: ORG.slug,
    });
  });

  it('approves nothing and takes the claim back when the profile was hidden between the page and the click', async () => {
    const { db, deps } = setup({});
    // The page and the re-read saw a listed profile; an admin has since hidden it.
    db.tables.organizations[0].admin_hidden = true;
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'error',
      message: CLAIM_COPY.hidden,
      note: null,
    });
    expect(db.calls.filter((call) => call.op === 'update')).toHaveLength(0);
    expect(db.calls.filter((call) => call.op === 'delete')).toEqual([
      expect.objectContaining({ table: 'org_claims', client: 'admin' }),
    ]);
    expect(db.tables.org_claims).toHaveLength(0);
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: null,
      verified: false,
      verified_at: null,
    });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('takes the claim back when the profile is hidden between the approval read and its write', async () => {
    const box: { db?: ReturnType<typeof fakeDb> } = {};
    const { db, deps } = setup({
      failOn: (call) => {
        // The approval has read a listed profile; the hide lands just before its write.
        if (call.table === 'organizations' && call.op === 'update') {
          box.db!.tables.organizations[0].admin_hidden = true;
        }
        return null;
      },
    });
    box.db = db;
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toEqual({
      status: 'error',
      message: CLAIM_COPY.hidden,
      note: null,
    });
    expect(db.tables.org_claims).toHaveLength(0);
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: null,
      verified: false,
      verified_at: null,
      admin_hidden: true,
    });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });
    expect(send).not.toHaveBeenCalled();
  });

  it('says so when the service role is missing instead of approving', async () => {
    const { db, deps } = setup({ withAdmin: false });
    expect(await submitDomainClaim({ slug: ORG.slug }, deps)).toMatchObject({
      status: 'error',
      message: CLAIM_COPY.autoApproveUnavailable,
    });
    expect(inserts(db.calls)).toHaveLength(0);
  });
});

describe('submitDocumentClaim', () => {
  const path = `${USER}/${ORG_ID}/1761670000000-letter.pdf`;

  it('records a pending document claim for an uploaded file and emails the claimant', async () => {
    const { db, deps, supabase } = setup({
      email: 'jane@gmail.com',
      storedFiles: { [`${USER}/${ORG_ID}`]: ['1761670000000-letter.pdf'] },
    });
    const state = await submitDocumentClaim(
      { slug: ORG.slug, evidencePath: path, note: '  I am the director.  ' },
      deps,
    );
    expect(state).toEqual({ status: 'pending', dispute: false });
    expect(supabase.listCalls).toEqual([
      { bucket: 'claim-evidence', folder: `${USER}/${ORG_ID}`, search: '1761670000000-letter.pdf' },
    ]);
    expect(db.tables.org_claims[0]).toMatchObject({
      org_id: ORG_ID,
      user_id: USER,
      status: 'pending',
      method: 'document',
      evidence_path: path,
      note: 'I am the director.',
    });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: null, verified: false });
    expect(send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: 'jane@gmail.com',
        subject: 'We received your claim for Ventura Food Share',
      }),
    );
  });

  it('marks a document claim on a claimed profile as a dispute', async () => {
    const { db, deps } = setup({
      org: { claimed_by: OTHER },
      storedFiles: { [`${USER}/${ORG_ID}`]: ['1761670000000-letter.pdf'] },
    });
    expect(
      await submitDocumentClaim({ slug: ORG.slug, evidencePath: path, note: '' }, deps),
    ).toEqual({ status: 'pending', dispute: true });
    expect(db.tables.org_claims[0]).toMatchObject({ note: DISPUTE_NOTE });
  });

  it('refuses a path for someone else or a file that is not there, keeping the note', async () => {
    const elsewhere = setup({ storedFiles: {} });
    const foreign = `${OTHER}/${ORG_ID}/1761670000000-letter.pdf`;
    expect(
      await submitDocumentClaim(
        { slug: ORG.slug, evidencePath: foreign, note: 'Keep me' },
        elsewhere.deps,
      ),
    ).toEqual({ status: 'error', message: CLAIM_COPY.uploadMissing, note: 'Keep me' });
    expect(
      await submitDocumentClaim(
        { slug: ORG.slug, evidencePath: path, note: 'Keep me' },
        elsewhere.deps,
      ),
    ).toEqual({ status: 'error', message: CLAIM_COPY.uploadMissing, note: 'Keep me' });
    expect(inserts(elsewhere.db.calls)).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a profile an admin hid or merged, keeping the note and writing nothing', async () => {
    const { db, deps, supabase } = setup({
      org: { admin_hidden: true },
      storedFiles: { [`${USER}/${ORG_ID}`]: ['1761670000000-letter.pdf'] },
    });
    expect(
      await submitDocumentClaim({ slug: ORG.slug, evidencePath: path, note: 'Keep me' }, deps),
    ).toEqual({ status: 'error', message: CLAIM_COPY.hidden, note: 'Keep me' });
    expect(db.calls).toHaveLength(0);
    expect(supabase.listCalls).toHaveLength(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('refuses a note over the limit before touching anything', async () => {
    const { db, deps } = setup({});
    const state = await submitDocumentClaim(
      { slug: ORG.slug, evidencePath: path, note: 'x'.repeat(1001) },
      deps,
    );
    expect(state).toMatchObject({
      status: 'error',
      message: 'Keep the note under 1000 characters.',
    });
    expect(db.calls).toHaveLength(0);
  });
});
