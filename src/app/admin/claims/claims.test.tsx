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
import { fakeSupabase, type RecordedCall } from '@/lib/admin/test-helpers';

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
