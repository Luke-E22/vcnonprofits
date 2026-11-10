import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  approveClaim: vi.fn(),
  rejectClaim: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/claims/review', () => ({
  approveClaim: mocks.approveClaim,
  rejectClaim: mocks.rejectClaim,
  REVIEW_NOTE_MAX_LENGTH: 1000,
}));

import { ClaimDecisionForm, ClaimDecisionQueue } from '@/components/admin/ClaimDecisionForm';
import { actionError, actionOk, IDLE_STATE } from '@/lib/admin/action-state';
import { approvalBlockFor } from '@/lib/admin/claims';
import { fakeSupabase, type RecordedCall, type RecordedQuery } from '@/lib/admin/test-helpers';

import { decideClaim } from './actions';
import AdminClaimsPage from './page';

const ADMIN = {
  id: '99999999-9999-4999-8999-999999999999',
  role: 'admin',
  email: 'admin@example.org',
};
const CLAIM_ID = '11111111-1111-4111-8111-111111111111';
const DISPUTE_ID = '22222222-2222-4222-8222-222222222222';

const PENDING = [
  {
    id: CLAIM_ID,
    org_id: 'org-1',
    user_id: 'user-1',
    status: 'pending',
    method: 'document',
    evidence_path: 'user-1/determination-letter.pdf',
    note: 'I am the executive director.',
    created_at: '2026-10-20T17:00:00Z',
    reviewed_at: null,
    organizations: {
      id: 'org-1',
      name: 'Food Share',
      slug: 'food-share-oxnard',
      ein: '770000001',
      claimed_by: null,
    },
    claimant: { email: 'director@foodshare.example.org' },
    reviewer: null,
  },
  {
    id: DISPUTE_ID,
    org_id: 'org-2',
    user_id: 'user-2',
    status: 'pending',
    method: 'document',
    evidence_path: null,
    note: null,
    created_at: '2026-10-21T17:00:00Z',
    reviewed_at: null,
    organizations: [
      {
        id: 'org-2',
        name: 'Ojai Arts',
        slug: 'ojai-arts-ojai',
        ein: '770000002',
        claimed_by: 'someone-else',
      },
    ],
    claimant: [{ email: 'board@ojaiarts.example.org' }],
    reviewer: null,
  },
];

const RESOLVED = [
  {
    id: '33333333-3333-4333-8333-333333333333',
    org_id: 'org-3',
    user_id: 'user-3',
    status: 'rejected',
    method: 'document',
    evidence_path: 'user-3/letter.pdf',
    note: 'Reviewer: The letter names a different organization.',
    created_at: '2026-10-01T17:00:00Z',
    reviewed_at: '2026-10-02T17:00:00Z',
    organizations: {
      id: 'org-3',
      name: 'Harbor Friends',
      slug: 'harbor-friends',
      ein: '770000003',
      claimed_by: null,
    },
    claimant: { email: 'someone@example.org' },
    reviewer: { email: 'admin@example.org' },
  },
];

function claimsClient() {
  return fakeSupabase((call: RecordedCall) => {
    if (call.kind === 'storage') {
      return {
        data: { signedUrl: `https://storage.example/signed/${String(call.args[0])}?token=t` },
      };
    }
    if (call.kind !== 'query' || call.table !== 'org_claims') return undefined;
    const pending = call.filters.some((f) => f.method === 'eq' && f.args[1] === 'pending');
    return { data: pending ? PENDING : RESOLVED };
  });
}

const MATCHED_ID = '44444444-4444-4444-8444-444444444444';
const FORGED_ID = '55555555-5555-4555-8555-555555555555';
const HIDDEN_ID = '66666666-6666-4666-8666-666666666666';
const MERGED_ID = '77777777-7777-4777-8777-777777777777';
const MERGE_TARGET = '88888888-8888-4888-8888-888888888888';
const CHAPTER_ID = '99999999-9999-4999-8999-999999999990';

function pendingClaim(
  id: string,
  method: string,
  email: string,
  organization: Record<string, unknown>,
) {
  return {
    id,
    org_id: organization.id,
    user_id: `user-${id.slice(0, 4)}`,
    status: 'pending',
    method,
    evidence_path: null,
    note: null,
    created_at: '2026-10-22T17:00:00Z',
    reviewed_at: null,
    organizations: {
      slug: `${String(organization.id)}-slug`,
      ein: '770000010',
      claimed_by: null,
      website: null,
      admin_hidden: false,
      merged_into: null,
      ...organization,
    },
    claimant: { email },
    reviewer: null,
  };
}

/** Pending claims for the domain check and the approval refusal marks. */
const CHECKED = [
  pendingClaim(MATCHED_ID, 'email_domain', 'director@mail.harborarts.test', {
    id: 'org-matched',
    name: 'Harbor Arts',
    website: 'https://www.harborarts.test/',
  }),
  pendingClaim(FORGED_ID, 'email_domain', 'someone@gmail.com', {
    id: 'org-forged',
    name: 'River Trust',
    website: 'rivertrust.test',
  }),
  pendingClaim(HIDDEN_ID, 'document', 'board@quietclub.example.org', {
    id: 'org-hidden',
    name: 'Quiet Club',
    admin_hidden: true,
  }),
  pendingClaim(MERGED_ID, 'email_domain', 'staff@oldname.example.org', {
    id: 'org-merged',
    name: 'Old Name Society',
    admin_hidden: true,
    merged_into: MERGE_TARGET,
  }),
  pendingClaim(CHAPTER_ID, 'email_domain', 'lead@nationalgroup.test', {
    id: 'org-chapter',
    name: 'Ventura Chapter',
    website: 'https://www.nationalgroup.test/chapters/ventura',
  }),
];

/** A resolved claim on a hidden organization: the queue has nothing left to refuse. */
const RESOLVED_HIDDEN = [
  {
    ...pendingClaim(HIDDEN_ID, 'document', 'board@quietclub.example.org', {
      id: 'org-hidden',
      name: 'Quiet Club',
      admin_hidden: true,
    }),
    status: 'rejected',
    reviewed_at: '2026-10-23T17:00:00Z',
  },
];

function checkedClient(targets: { error?: boolean } = {}) {
  return fakeSupabase((call: RecordedCall) => {
    if (call.kind !== 'query') return undefined;
    if (call.table === 'organizations') {
      if (targets.error) return { error: { message: 'connection reset' } };
      return { data: [{ id: MERGE_TARGET, name: 'Ventura Heritage Society' }] };
    }
    if (call.table !== 'org_claims') return undefined;
    const pending = call.filters.some((f) => f.method === 'eq' && f.args[1] === 'pending');
    return { data: pending ? CHECKED : RESOLVED_HIDDEN };
  });
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
});

afterEach(() => cleanup());

describe('the claims queue', () => {
  it('lists pending claims with the claimant, method, note, evidence link and both decisions', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = claimsClient();
    mocks.createAdminClient.mockReturnValue(fake.client);

    render(await AdminClaimsPage());

    const pending = screen.getByRole('table', { name: 'Pending claims' });
    const rows = within(pending).getAllByRole('row');
    expect(rows).toHaveLength(3);

    const first = rows[1];
    expect(within(first).getByRole('link', { name: 'Food Share' })).toHaveAttribute(
      'href',
      '/admin/organizations/org-1',
    );
    expect(within(first).getByText('director@foodshare.example.org')).toBeInTheDocument();
    expect(within(first).getByText('Document')).toBeInTheDocument();
    expect(within(first).getByText('I am the executive director.')).toBeInTheDocument();
    const evidence = within(first).getByRole('link', { name: /Open evidence/ });
    expect(evidence).toHaveAttribute(
      'href',
      'https://storage.example/signed/user-1/determination-letter.pdf?token=t',
    );
    expect(evidence).toHaveAttribute('target', '_blank');
    expect(within(first).getByLabelText('Note')).toBeInTheDocument();
    expect(
      within(first).getByRole('button', { name: 'Approve the claim on Food Share' }),
    ).toHaveAttribute('value', 'approve');
    expect(
      within(first).getByRole('button', { name: 'Reject the claim on Food Share' }),
    ).toHaveAttribute('value', 'reject');

    // The signed link comes from the private bucket and lasts ten minutes.
    const storage = fake.calls.filter((call) => call.kind === 'storage');
    expect(storage).toEqual([
      {
        kind: 'storage',
        bucket: 'claim-evidence',
        method: 'createSignedUrl',
        args: ['user-1/determination-letter.pdf', 600],
      },
    ]);

    const second = rows[2];
    expect(
      within(second).getByText('Dispute: already claimed by someone else'),
    ).toBeInTheDocument();
    expect(within(second).getByText('board@ojaiarts.example.org')).toBeInTheDocument();
    expect(within(second).queryByRole('link', { name: /Open evidence/ })).toBeNull();
  });

  it('shows resolved claims newest first with the reviewer', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = claimsClient();
    mocks.createAdminClient.mockReturnValue(fake.client);

    render(await AdminClaimsPage());

    const resolved = screen.getByRole('table', { name: 'Resolved claims' });
    expect(within(resolved).getByText('Harbor Friends')).toBeInTheDocument();
    expect(within(resolved).getByText('Rejected')).toBeInTheDocument();
    expect(within(resolved).getByText('admin@example.org')).toBeInTheDocument();
    const read = fake.calls.find(
      (call) => call.kind === 'query' && call.filters.some((f) => f.method === 'neq'),
    );
    expect(read && read.kind === 'query' && read.modifiers[0]).toEqual({
      method: 'order',
      args: ['reviewed_at', { ascending: false, nullsFirst: false }],
    });
  });

  it('says so when nothing is waiting', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(fakeSupabase(() => ({ data: [] })).client);
    render(await AdminClaimsPage());
    expect(screen.getByText('No claims are waiting.')).toBeInTheDocument();
    expect(screen.getByText('No claims have been decided yet.')).toBeInTheDocument();
  });
});

describe('the claims queue checks', () => {
  it('says whether an email domain claim matches the website, and nothing for a document claim', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(checkedClient().client);
    render(await AdminClaimsPage());

    const pending = screen.getByRole('table', { name: 'Pending claims' });
    const [, matched, forged, hidden, merged, chapter] = within(pending).getAllByRole('row');

    // A subdomain of the claimant's mail server still reduces to the website's domain.
    expect(within(matched).getByText('Email domain')).toBeInTheDocument();
    expect(within(matched).getByText('Domain matched')).toHaveClass('text-kelp');
    expect(within(matched).getByText('Website www.harborarts.test')).toBeInTheDocument();
    expect(within(matched).queryByText('Domain does not match')).toBeNull();

    // A pending domain claim from an address elsewhere never passed the claim page's check.
    expect(within(forged).getByText('Domain does not match')).toHaveClass('text-gold');
    expect(within(forged).getByText('Website rivertrust.test')).toBeInTheDocument();
    expect(within(forged).queryByText('Domain matched')).toBeNull();

    expect(within(hidden).getByText('Document')).toBeInTheDocument();
    expect(within(hidden).queryByText(/^Domain/)).toBeNull();
    expect(within(hidden).queryByText(/^Website|No website on file/)).toBeNull();

    // No website on file: a domain claim cannot match.
    expect(within(merged).getByText('Domain does not match')).toBeInTheDocument();
    expect(within(merged).getByText('No website on file')).toBeInTheDocument();

    // A page further in than the home page can be one chapter on somebody else's site.
    expect(within(chapter).getByText('Domain does not match')).toBeInTheDocument();
    expect(within(chapter).queryByText('Domain matched')).toBeNull();
  });

  it('marks a claim on a hidden or merged organization, whose approval will be refused', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = checkedClient();
    mocks.createAdminClient.mockReturnValue(fake.client);
    render(await AdminClaimsPage());

    const pending = screen.getByRole('table', { name: 'Pending claims' });
    const [, matched, forged, hidden, merged] = within(pending).getAllByRole('row');

    for (const row of [matched, forged]) {
      expect(within(row).queryByText(/Approve will be refused/)).toBeNull();
      expect(within(row).getByRole('button', { name: /^Approve the claim/ })).not.toHaveAttribute(
        'aria-describedby',
      );
    }

    const hiddenNote = within(hidden).getByText(
      'Hidden from the site, so Approve will be refused. Unhide it first, or reject the claim.',
    );
    expect(hiddenNote).toHaveClass('text-gold');
    expect(
      within(hidden).getByRole('button', { name: 'Approve the claim on Quiet Club' }),
    ).toHaveAttribute('aria-describedby', hiddenNote.id);
    expect(hiddenNote.id).toBe(`approval-note-${HIDDEN_ID}`);
    // Reject stays available, so the queue can be cleared.
    expect(
      within(hidden).getByRole('button', { name: 'Reject the claim on Quiet Club' }),
    ).toBeInTheDocument();

    const target = within(merged).getByRole('link', { name: 'Ventura Heritage Society' });
    expect(target).toHaveAttribute('href', `/admin/organizations/${MERGE_TARGET}`);
    const mergedNote = target.parentElement as HTMLElement;
    expect(mergedNote).toHaveTextContent(
      'Merged into Ventura Heritage Society, so Approve will be refused. Reject the claim.',
    );
    expect(
      within(merged).getByRole('button', { name: 'Approve the claim on Old Name Society' }),
    ).toHaveAttribute('aria-describedby', `approval-note-${MERGED_ID}`);

    // The merge target's name is read once, for the merged claims only.
    const targetReads = fake.calls.filter(
      (call): call is RecordedQuery => call.kind === 'query' && call.table === 'organizations',
    );
    expect(targetReads).toHaveLength(1);
    expect(targetReads[0].filters).toEqual([{ method: 'in', args: ['id', [MERGE_TARGET]] }]);
    expect(fake.writes()).toEqual([]);

    // A decided claim is past the point of approval: the resolved list carries no mark.
    const resolved = screen.getByRole('table', { name: 'Resolved claims' });
    expect(within(resolved).getByText('Quiet Club')).toBeInTheDocument();
    expect(within(resolved).queryByText(/Approve will be refused/)).toBeNull();
  });

  it('still marks a merged organization when the name of the one it went into cannot be read', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(checkedClient({ error: true }).client);
    render(await AdminClaimsPage());
    const link = screen.getByRole('link', { name: 'another organization' });
    expect(link).toHaveAttribute('href', `/admin/organizations/${MERGE_TARGET}`);
    expect(link.parentElement).toHaveTextContent(
      'Merged into another organization, so Approve will be refused. Reject the claim.',
    );
  });

  it('reads no merge targets when no pending claim is on a merged organization', async () => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    const fake = claimsClient();
    mocks.createAdminClient.mockReturnValue(fake.client);
    render(await AdminClaimsPage());
    expect(fake.calls.some((call) => call.kind === 'query' && call.table === 'organizations')).toBe(
      false,
    );
    expect(screen.queryByText(/Approve will be refused/)).toBeNull();
  });
});

describe('approvalBlockFor', () => {
  it('names a merge first, then an admin hide, and nothing for a listed organization', () => {
    expect(approvalBlockFor({ admin_hidden: true, merged_into: MERGE_TARGET })).toBe('merged');
    expect(approvalBlockFor({ admin_hidden: false, merged_into: MERGE_TARGET })).toBe('merged');
    expect(approvalBlockFor({ admin_hidden: true, merged_into: null })).toBe('hidden');
    expect(approvalBlockFor({ admin_hidden: false, merged_into: null })).toBeNull();
    expect(approvalBlockFor(null)).toBeNull();
  });
});

describe('decideClaim', () => {
  function form(values: Record<string, string>): FormData {
    const data = new FormData();
    for (const [key, value] of Object.entries(values)) data.set(key, value);
    return data;
  }

  beforeEach(() => {
    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(fakeSupabase().client);
  });

  it('approves through approveClaim with the admin as reviewer', async () => {
    mocks.approveClaim.mockResolvedValue({
      ok: true,
      claimId: CLAIM_ID,
      status: 'approved',
      orgId: 'org-1',
      userId: 'user-1',
      alreadyDone: false,
      emailed: true,
      previousClaimantId: null,
    });
    const state = await decideClaim(
      IDLE_STATE,
      form({ claim_id: CLAIM_ID, decision: 'approve', note: '', organization_name: 'Food Share' }),
    );
    expect(mocks.approveClaim).toHaveBeenCalledWith({
      claimId: CLAIM_ID,
      reviewerId: ADMIN.id,
      note: null,
    });
    expect(state).toMatchObject({
      status: 'ok',
      message: 'Claim on Food Share approved. The claimant was emailed.',
    });
    expect(mocks.revalidatePath).toHaveBeenCalledWith('/admin/claims');
  });

  it('rejects with the note through rejectClaim', async () => {
    mocks.rejectClaim.mockResolvedValue({
      ok: true,
      claimId: CLAIM_ID,
      status: 'rejected',
      orgId: 'org-1',
      userId: 'user-1',
      alreadyDone: false,
      emailed: false,
      previousClaimantId: null,
    });
    const state = await decideClaim(
      IDLE_STATE,
      form({
        claim_id: CLAIM_ID,
        decision: 'reject',
        note: 'The letter is for another EIN.',
        organization_name: 'Food Share',
      }),
    );
    expect(mocks.rejectClaim).toHaveBeenCalledWith({
      claimId: CLAIM_ID,
      reviewerId: ADMIN.id,
      note: 'The letter is for another EIN.',
    });
    expect(state.message).toBe(
      'Claim on Food Share rejected. No email went out, so tell the claimant yourself.',
    );
  });

  it('asks for a note before a rejection and calls nothing', async () => {
    const state = await decideClaim(IDLE_STATE, form({ claim_id: CLAIM_ID, decision: 'reject' }));
    expect(state.status).toBe('error');
    expect(state.fieldErrors.note).toMatch(/Add a note before rejecting/);
    expect(mocks.rejectClaim).not.toHaveBeenCalled();
  });

  it('shows the review module refusal in text', async () => {
    mocks.approveClaim.mockResolvedValue({
      ok: false,
      claimId: CLAIM_ID,
      error: 'already_decided',
      message: 'This claim was already decided the other way.',
    });
    const state = await decideClaim(IDLE_STATE, form({ claim_id: CLAIM_ID, decision: 'approve' }));
    expect(state).toMatchObject({
      status: 'error',
      message:
        'The claim on this organization was not decided. This claim was already decided the other way.',
    });
  });

  it('does nothing without Supabase', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    const state = await decideClaim(IDLE_STATE, form({ claim_id: CLAIM_ID, decision: 'approve' }));
    expect(state.message).toBe('Admin needs a Supabase project. This preview has none.');
    expect(mocks.approveClaim).not.toHaveBeenCalled();
  });
});

describe('ClaimDecisionQueue', () => {
  it('keeps the outcome in view after the decided row leaves the list', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (_state: unknown, formData: FormData) =>
      actionOk(
        `Claim on ${String(formData.get('organization_name'))} approved. No email went out, so tell the claimant yourself.`,
      ),
    );
    const { rerender } = render(
      <ClaimDecisionQueue action={action}>
        <ClaimDecisionForm claimId={CLAIM_ID} organizationName="Food Share" />
      </ClaimDecisionQueue>,
    );
    await user.click(screen.getByRole('button', { name: 'Approve the claim on Food Share' }));
    const message =
      'Claim on Food Share approved. No email went out, so tell the claimant yourself.';
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect((action.mock.calls[0][1] as FormData).get('decision')).toBe('approve');

    // The page revalidates: the claim is no longer pending and its row is gone.
    rerender(
      <ClaimDecisionQueue action={action}>
        <p>No claims are waiting.</p>
      </ClaimDecisionQueue>,
    );
    expect(screen.getByText('No claims are waiting.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(message);
  });

  it('shows a field error only under the row that was sent', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (_state: unknown, formData: FormData) =>
      actionError(
        'Check the fields marked below.',
        { note: 'Add a note before rejecting. The claimant reads it in the email.' },
        [],
        { claim_id: [String(formData.get('claim_id'))] },
      ),
    );
    render(
      <ClaimDecisionQueue action={action}>
        <ClaimDecisionForm claimId={CLAIM_ID} organizationName="Food Share" />
        <ClaimDecisionForm claimId={DISPUTE_ID} organizationName="Ojai Arts" />
      </ClaimDecisionQueue>,
    );
    await user.click(screen.getByRole('button', { name: 'Reject the claim on Ojai Arts' }));
    expect(await screen.findByText(/Add a note before rejecting/)).toBeInTheDocument();
    expect(screen.getAllByText(/Add a note before rejecting/)).toHaveLength(1);
    expect(document.getElementById(`note-${DISPUTE_ID}`)).toHaveAttribute('aria-invalid', 'true');
    expect(document.getElementById(`note-${CLAIM_ID}`)).not.toHaveAttribute('aria-invalid');
  });
});
