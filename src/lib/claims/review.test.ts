import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fakeDb, type FakeCall, type Row } from './test-helpers';

vi.mock('server-only', () => ({}));

const createAdminClientMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }));

const sendEmailMock = vi.hoisted(() =>
  vi.fn(async (message: { to: string | string[]; subject: string }) => {
    void message;
    return { sent: true as const, id: 'email-1' };
  }),
);
vi.mock('@/lib/email', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/email')>();
  return { ...actual, sendEmail: sendEmailMock };
});

import { approveClaim, approveClaimWithClient, rejectClaim, rejectClaimWithClient } from './review';

const CLAIM = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const ORG = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CLAIMANT = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const REVIEWER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const SOMEONE_ELSE = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const NOW = new Date('2026-10-28T18:00:00.000Z');

function seed(
  overrides: { claim?: Row; org?: Row; profile?: Row; others?: Row[]; claims?: Row[] } = {},
) {
  return {
    org_claims: [
      {
        id: CLAIM,
        org_id: ORG,
        user_id: CLAIMANT,
        status: 'pending',
        method: 'document',
        note: 'I am the executive director.',
        evidence_path: `${CLAIMANT}/${ORG}/1761670000000-letter.pdf`,
        reviewed_by: null,
        reviewed_at: null,
        ...overrides.claim,
      },
      ...(overrides.claims ?? []),
    ],
    organizations: [
      {
        id: ORG,
        name: 'Ventura Food Share',
        claimed_by: null,
        verified: false,
        verified_at: null,
        // The column default (not null default false).
        admin_hidden: false,
        ...overrides.org,
      },
    ],
    profiles: [
      {
        id: CLAIMANT,
        email: 'jane@venturafoodshare.org',
        role: 'donor',
        org_id: null,
        ...overrides.profile,
      },
      ...(overrides.others ?? []),
    ],
  };
}

/** The profile row with this id. */
function profileOf(tables: Record<string, Row[]>, id: string) {
  return tables.profiles.find((row) => row.id === id);
}

/** The person a dispute is decided against: a member attached to the organization. */
const HOLDER: Row = {
  id: SOMEONE_ELSE,
  email: 'sam@venturafoodshare.org',
  role: 'member',
  org_id: ORG,
};

/** The organization and both profiles exactly as seeded, for checking an undo. */
const UNTOUCHED_ORG = { claimed_by: null, verified: false, verified_at: null };

function writes(calls: FakeCall[]) {
  return calls.filter((call) => call.op !== 'select');
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  sendEmailMock.mockClear();
  createAdminClientMock.mockReset();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('approveClaim', () => {
  it('approves the claim, verifies the organization, makes the claimant a member and emails them', async () => {
    const db = fakeDb(seed());
    createAdminClientMock.mockReturnValue(db);

    const result = await approveClaim({
      claimId: CLAIM,
      reviewerId: REVIEWER,
      note: 'Letter checks out.',
    });

    expect(result).toEqual({
      ok: true,
      claimId: CLAIM,
      status: 'approved',
      orgId: ORG,
      userId: CLAIMANT,
      alreadyDone: false,
      emailed: true,
      previousClaimantId: null,
    });

    const [orgWrite, profileWrite, claimWrite] = writes(db.calls);
    expect(orgWrite).toMatchObject({
      table: 'organizations',
      op: 'update',
      values: { claimed_by: CLAIMANT, verified: true, verified_at: NOW.toISOString() },
      filters: [
        ['eq', 'id', ORG],
        ['eq', 'admin_hidden', false],
      ],
    });
    expect(profileWrite).toMatchObject({
      table: 'profiles',
      op: 'update',
      values: { role: 'member', org_id: ORG },
      filters: [['eq', 'id', CLAIMANT]],
    });
    expect(claimWrite).toMatchObject({
      table: 'org_claims',
      op: 'update',
      values: {
        status: 'approved',
        reviewed_by: REVIEWER,
        reviewed_at: NOW.toISOString(),
        note: 'I am the executive director.\n\nReviewer: Letter checks out.',
      },
      filters: [
        ['eq', 'id', CLAIM],
        ['eq', 'status', 'pending'],
      ],
    });

    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: CLAIMANT,
      verified: true,
      verified_at: NOW.toISOString(),
    });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'member', org_id: ORG });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'approved', reviewed_by: REVIEWER });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const email = sendEmailMock.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(email.to).toBe('jane@venturafoodshare.org');
    expect(email.subject).toBe('Your claim for Ventura Food Share is approved');
    expect(email.text).toContain('/join');
  });

  it('is idempotent: a second approval writes nothing and sends no second email', async () => {
    const db = fakeDb(seed());
    createAdminClientMock.mockReturnValue(db);

    await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
    const writesAfterFirst = writes(db.calls).length;
    const again = await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });

    expect(again).toMatchObject({
      ok: true,
      status: 'approved',
      alreadyDone: true,
      emailed: false,
    });
    expect(writes(db.calls)).toHaveLength(writesAfterFirst);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the admin role for an admin who claims', async () => {
    const db = fakeDb(seed({ profile: { role: 'admin' } }));
    createAdminClientMock.mockReturnValue(db);

    await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'admin', org_id: ORG });
  });

  it('moves a disputed profile to the claimant and detaches the person who held it', async () => {
    const db = fakeDb(
      seed({
        org: { claimed_by: SOMEONE_ELSE, verified: true, verified_at: '2026-01-05T00:00:00.000Z' },
        others: [HOLDER],
      }),
    );
    createAdminClientMock.mockReturnValue(db);

    const result = await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
    expect(result).toMatchObject({ ok: true, previousClaimantId: SOMEONE_ELSE });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: CLAIMANT,
      verified: true,
      verified_at: NOW.toISOString(),
    });
    // One account manages the organization: the claimant, not the person ruled against.
    expect(profileOf(db.tables, CLAIMANT)).toMatchObject({ role: 'member', org_id: ORG });
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'donor', org_id: null });
    expect(db.tables.profiles.filter((row) => row.org_id === ORG)).toHaveLength(1);
    const detach = writes(db.calls).find(
      (call) => call.table === 'profiles' && call.values?.org_id === null,
    );
    expect(detach?.filters).toEqual([
      ['eq', 'id', SOMEONE_ELSE],
      ['eq', 'org_id', ORG],
    ]);
    // Only the claimant is emailed.
    expect(sendEmailMock).toHaveBeenCalledTimes(1);
  });

  it('keeps the admin role of a displaced holder who is an admin, without the organization', async () => {
    const db = fakeDb(
      seed({
        org: { claimed_by: SOMEONE_ELSE, verified: true },
        others: [{ ...HOLDER, role: 'admin' }],
      }),
    );
    createAdminClientMock.mockReturnValue(db);

    await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'admin', org_id: null });
  });

  it('detaches someone attached by hand even when claimed_by is empty', async () => {
    const db = fakeDb(seed({ others: [HOLDER] }));
    createAdminClientMock.mockReturnValue(db);

    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: true,
      previousClaimantId: null,
    });
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'donor', org_id: null });
  });

  it('refuses a rejected claim, a claimant who manages another organization and bad input', async () => {
    const rejected = fakeDb(seed({ claim: { status: 'rejected' } }));
    createAdminClientMock.mockReturnValue(rejected);
    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'already_decided',
    });
    expect(writes(rejected.calls)).toHaveLength(0);

    const elsewhere = fakeDb(seed({ profile: { role: 'member', org_id: SOMEONE_ELSE } }));
    createAdminClientMock.mockReturnValue(elsewhere);
    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'claimant_manages_another_organization',
    });
    expect(writes(elsewhere.calls)).toHaveLength(0);

    expect(await approveClaim({ claimId: 'not-a-uuid', reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'invalid_input',
    });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('refuses a profile an admin hid or merged, writing and sending nothing', async () => {
    for (const org of [
      { admin_hidden: true },
      { admin_hidden: true, merged_into: SOMEONE_ELSE },
      { admin_hidden: true, claimed_by: SOMEONE_ELSE, verified: true },
    ]) {
      const db = fakeDb(seed({ org }));
      createAdminClientMock.mockReturnValue(db);
      const result = await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
      expect(result, JSON.stringify(org)).toEqual({
        ok: false,
        claimId: CLAIM,
        error: 'organization_hidden',
        message:
          'This organization is hidden from the site, so the claim was not approved. Unhide it first, or reject the claim.',
      });
      expect(writes(db.calls)).toHaveLength(0);
      expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
    }

    // The email domain path is refused the same way.
    const domain = fakeDb(seed({ claim: { method: 'email_domain' }, org: { admin_hidden: true } }));
    expect(
      await approveClaimWithClient(domain as never, {
        claimId: CLAIM,
        reviewerId: null,
        onlyIfUnclaimed: true,
        send: sendEmailMock,
      }),
    ).toMatchObject({ ok: false, error: 'organization_hidden' });
    expect(writes(domain.calls)).toHaveLength(0);
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('refuses when an admin hides or merges the profile between the read and the write', async () => {
    for (const domainPath of [false, true]) {
      // The approval reads a listed profile; the hide lands just before its organization write.
      const box: { db?: ReturnType<typeof fakeDb> } = {};
      const db = fakeDb(seed(domainPath ? { claim: { method: 'email_domain' } } : {}), {
        failOn: (call) => {
          if (call.table === 'organizations' && call.op === 'update') {
            Object.assign(box.db!.tables.organizations[0], {
              admin_hidden: true,
              merged_into: SOMEONE_ELSE,
            });
          }
          return null;
        },
      });
      box.db = db;

      const result = await approveClaimWithClient(db as never, {
        claimId: CLAIM,
        reviewerId: domainPath ? null : REVIEWER,
        onlyIfUnclaimed: domainPath,
        send: sendEmailMock,
      });
      expect(result, `domain path ${domainPath}`).toMatchObject({
        ok: false,
        claimId: CLAIM,
        error: 'organization_hidden',
      });
      // The guarded organization write matched nothing, and nothing else was written.
      expect(writes(db.calls)).toEqual([
        expect.objectContaining({
          table: 'organizations',
          op: 'update',
          filters: expect.arrayContaining([['eq', 'admin_hidden', false]]),
        }),
      ]);
      expect(db.tables.organizations[0]).toMatchObject({
        ...UNTOUCHED_ORG,
        admin_hidden: true,
      });
      expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });
      expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending', reviewed_by: null });
    }
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('reports a profile removed between the read and the write as not found', async () => {
    const box: { db?: ReturnType<typeof fakeDb> } = {};
    const db = fakeDb(seed(), {
      failOn: (call) => {
        if (call.table === 'organizations' && call.op === 'update') {
          box.db!.tables.organizations = [];
        }
        return null;
      },
    });
    box.db = db;
    createAdminClientMock.mockReturnValue(db);
    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'organization_not_found',
    });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('reports a missing claim and a missing service role', async () => {
    createAdminClientMock.mockReturnValue(fakeDb({ org_claims: [] }));
    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'claim_not_found',
    });
    createAdminClientMock.mockReturnValue(null);
    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'not_configured',
    });
  });

  it('undoes the organization when the profile write fails, so nothing shows as verified', async () => {
    const db = fakeDb(seed(), {
      failOn: (call) =>
        call.table === 'profiles' && call.op === 'update' ? { message: 'boom' } : null,
    });
    createAdminClientMock.mockReturnValue(db);

    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'database_error',
    });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
    expect(db.tables.organizations[0]).toMatchObject(UNTOUCHED_ORG);
    expect(sendEmailMock).not.toHaveBeenCalled();

    // A rejection afterwards leaves the organization unclaimed and unverified.
    expect(
      await rejectClaimWithClient(db as never, {
        claimId: CLAIM,
        reviewerId: REVIEWER,
        note: 'No.',
        send: sendEmailMock,
      }),
    ).toMatchObject({ ok: true, status: 'rejected' });
    expect(db.tables.organizations[0]).toMatchObject(UNTOUCHED_ORG);
    expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });
  });

  it('undoes every earlier write when the claim write fails, the displaced holder included', async () => {
    const before = seed({
      org: { claimed_by: SOMEONE_ELSE, verified: true, verified_at: '2026-01-05T00:00:00.000Z' },
      others: [HOLDER],
    });
    const db = fakeDb(before, {
      failOn: (call) =>
        call.table === 'org_claims' && call.op === 'update' ? { message: 'boom' } : null,
    });
    createAdminClientMock.mockReturnValue(db);

    expect(await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'database_error',
    });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: SOMEONE_ELSE,
      verified: true,
      verified_at: '2026-01-05T00:00:00.000Z',
    });
    expect(profileOf(db.tables, CLAIMANT)).toMatchObject({ role: 'donor', org_id: null });
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'member', org_id: ORG });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('says so when the undo fails too, and a rejection then takes the hold back', async () => {
    let profileUpdates = 0;
    const failOrganizationUndo = { value: true };
    const db = fakeDb(seed(), {
      failOn: (call) => {
        // The claimant write fails, and so does putting the organization back.
        if (call.table === 'profiles' && call.op === 'update' && profileUpdates++ === 0) {
          return { message: 'boom' };
        }
        if (
          call.table === 'organizations' &&
          call.op === 'update' &&
          call.values?.verified === false
        ) {
          return failOrganizationUndo.value ? { message: 'still down' } : null;
        }
        return null;
      },
    });
    createAdminClientMock.mockReturnValue(db);

    const result = await approveClaim({ claimId: CLAIM, reviewerId: REVIEWER });
    expect(result).toMatchObject({ ok: false, error: 'partially_applied' });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: CLAIMANT, verified: true });

    failOrganizationUndo.value = false;
    expect(await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' })).toMatchObject({
      ok: true,
      status: 'rejected',
    });
    expect(db.tables.organizations[0]).toMatchObject(UNTOUCHED_ORG);
  });

  it('with onlyIfUnclaimed (the domain path) never takes a profile from someone else', async () => {
    const db = fakeDb(
      seed({ org: { claimed_by: SOMEONE_ELSE }, claim: { method: 'email_domain' } }),
    );
    const result = await approveClaimWithClient(db as never, {
      claimId: CLAIM,
      reviewerId: null,
      onlyIfUnclaimed: true,
      send: sendEmailMock,
    });
    expect(result).toMatchObject({ ok: false, error: 'organization_already_claimed' });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: SOMEONE_ELSE });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
  });

  it('with onlyIfUnclaimed leaves alone a profile someone is attached to by hand', async () => {
    const db = fakeDb(seed({ claim: { method: 'email_domain' }, others: [HOLDER] }));
    const result = await approveClaimWithClient(db as never, {
      claimId: CLAIM,
      reviewerId: null,
      onlyIfUnclaimed: true,
      send: sendEmailMock,
    });
    expect(result).toMatchObject({ ok: false, error: 'organization_already_claimed' });
    expect(writes(db.calls)).toHaveLength(0);
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'member', org_id: ORG });
  });

  it('with onlyIfUnclaimed approves an unclaimed profile with no reviewer', async () => {
    const db = fakeDb(seed({ claim: { method: 'email_domain', note: null } }));
    const result = await approveClaimWithClient(db as never, {
      claimId: CLAIM,
      reviewerId: null,
      onlyIfUnclaimed: true,
      send: sendEmailMock,
    });
    expect(result).toMatchObject({ ok: true, status: 'approved' });
    const orgWrite = writes(db.calls).find((call) => call.table === 'organizations');
    expect(orgWrite?.filters).toContainEqual([
      'or',
      `claimed_by.is.null,claimed_by.eq.${CLAIMANT}`,
    ]);
    expect(db.tables.org_claims[0]).toMatchObject({
      status: 'approved',
      reviewed_by: null,
      reviewed_at: NOW.toISOString(),
    });
  });
});

describe('rejectClaim', () => {
  it('rejects the claim with the reviewer and emails the claimant the note', async () => {
    const db = fakeDb(seed());
    createAdminClientMock.mockReturnValue(db);

    const result = await rejectClaim({
      claimId: CLAIM,
      reviewerId: REVIEWER,
      note: 'The letter names a different organization.',
    });

    expect(result).toEqual({
      ok: true,
      claimId: CLAIM,
      status: 'rejected',
      orgId: ORG,
      userId: CLAIMANT,
      alreadyDone: false,
      emailed: true,
      previousClaimantId: null,
    });
    const allWrites = writes(db.calls);
    expect(allWrites).toHaveLength(1);
    expect(allWrites[0]).toMatchObject({
      table: 'org_claims',
      op: 'update',
      values: {
        status: 'rejected',
        reviewed_by: REVIEWER,
        reviewed_at: NOW.toISOString(),
        note: 'I am the executive director.\n\nReviewer: The letter names a different organization.',
      },
      filters: [
        ['eq', 'id', CLAIM],
        ['eq', 'status', 'pending'],
      ],
    });
    // Nothing on the organization or the profile changes.
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: null, verified: false });
    expect(db.tables.profiles[0]).toMatchObject({ role: 'donor', org_id: null });

    expect(sendEmailMock).toHaveBeenCalledTimes(1);
    const email = sendEmailMock.mock.calls[0][0] as { to: string; subject: string; text: string };
    expect(email.to).toBe('jane@venturafoodshare.org');
    expect(email.subject).toBe('Your claim for Ventura Food Share was not approved');
    expect(email.text).toContain(
      'Note from the reviewer: The letter names a different organization.',
    );
  });

  it('still rejects a claim on a profile an admin hid, so the queue can be cleared', async () => {
    const db = fakeDb(seed({ org: { admin_hidden: true } }));
    createAdminClientMock.mockReturnValue(db);
    expect(
      await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'This listing was merged.' }),
    ).toMatchObject({ ok: true, status: 'rejected', emailed: true });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'rejected' });
    expect(db.tables.organizations[0]).toMatchObject({ claimed_by: null, admin_hidden: true });
  });

  it('hands an organization left by a failed dispute approval back to its approved holder', async () => {
    // The approval moved claimed_by and stopped, and its undo failed: the organization points at
    // the claimant, whose profile is attached, while the holder's approved claim still stands.
    const db = fakeDb(
      seed({
        org: { claimed_by: CLAIMANT, verified: true, verified_at: NOW.toISOString() },
        profile: { role: 'member', org_id: ORG },
        others: [HOLDER],
        claims: [
          {
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            org_id: ORG,
            user_id: SOMEONE_ELSE,
            status: 'approved',
            method: 'document',
            note: null,
            reviewed_by: REVIEWER,
            reviewed_at: '2026-01-05T00:00:00.000Z',
          },
        ],
      }),
    );
    createAdminClientMock.mockReturnValue(db);

    expect(await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' })).toMatchObject({
      ok: true,
      status: 'rejected',
    });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: SOMEONE_ELSE,
      verified: true,
      verified_at: '2026-01-05T00:00:00.000Z',
    });
    expect(profileOf(db.tables, CLAIMANT)).toMatchObject({ role: 'donor', org_id: null });
    expect(profileOf(db.tables, SOMEONE_ELSE)).toMatchObject({ role: 'member', org_id: ORG });
  });

  it('keeps a founding partner verified when it takes a hold back', async () => {
    const db = fakeDb(
      seed({
        org: {
          claimed_by: CLAIMANT,
          verified: true,
          verified_at: NOW.toISOString(),
          founding_partner: true,
        },
      }),
    );
    createAdminClientMock.mockReturnValue(db);
    await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' });
    expect(db.tables.organizations[0]).toMatchObject({
      claimed_by: null,
      verified: true,
      verified_at: null,
    });
  });

  it('leaves the claim pending when taking the hold back fails', async () => {
    const db = fakeDb(seed({ org: { claimed_by: CLAIMANT, verified: true } }), {
      failOn: (call) =>
        call.table === 'organizations' && call.op === 'update' ? { message: 'boom' } : null,
    });
    createAdminClientMock.mockReturnValue(db);
    expect(await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' })).toMatchObject({
      ok: false,
      error: 'database_error',
    });
    expect(db.tables.org_claims[0]).toMatchObject({ status: 'pending' });
    expect(sendEmailMock).not.toHaveBeenCalled();
  });

  it('is idempotent and never undoes an approval', async () => {
    const db = fakeDb(seed());
    createAdminClientMock.mockReturnValue(db);
    await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' });
    const again = await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER, note: 'No.' });
    expect(again).toMatchObject({ ok: true, alreadyDone: true, emailed: false });
    expect(writes(db.calls)).toHaveLength(1);
    expect(sendEmailMock).toHaveBeenCalledTimes(1);

    const approved = fakeDb(seed({ claim: { status: 'approved' } }));
    createAdminClientMock.mockReturnValue(approved);
    expect(await rejectClaim({ claimId: CLAIM, reviewerId: REVIEWER })).toMatchObject({
      ok: false,
      error: 'already_decided',
    });
    expect(writes(approved.calls)).toHaveLength(0);
  });
});
