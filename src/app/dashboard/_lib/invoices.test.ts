// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type Stripe from 'stripe';

import {
  INVOICE_LIMIT,
  listMembershipInvoices,
  toMembershipInvoice,
  type InvoiceReader,
} from './invoices';

/** 2026-10-24T19:00:00Z and a day earlier, in Stripe's Unix seconds. */
const OCT_24 = Date.parse('2026-10-24T19:00:00Z') / 1000;
const OCT_23 = OCT_24 - 24 * 60 * 60;

function invoice(overrides: Partial<Record<string, unknown>> = {}): Stripe.Invoice {
  return {
    id: 'in_1',
    number: 'VCN-0001',
    status: 'paid',
    total: 24000,
    currency: 'usd',
    created: OCT_23,
    status_transitions: { finalized_at: OCT_24, paid_at: OCT_24, marked_uncollectible_at: null },
    hosted_invoice_url: 'https://invoice.stripe.com/i/acct_1/test_in_1',
    ...overrides,
  } as unknown as Stripe.Invoice;
}

function reader(list: InvoiceReader['invoices']['list']): InvoiceReader {
  return { invoices: { list } };
}

describe('toMembershipInvoice', () => {
  it('maps a paid invoice to its issue date, total, status and hosted page', () => {
    expect(toMembershipInvoice(invoice())).toEqual({
      id: 'in_1',
      number: 'VCN-0001',
      issuedAt: '2026-10-24T19:00:00.000Z',
      amount: '$240',
      status: 'Paid',
      url: 'https://invoice.stripe.com/i/acct_1/test_in_1',
    });
  });

  it('words every status a member can see, keeps cents, and dates by creation when not finalized', () => {
    expect(toMembershipInvoice(invoice({ status: 'open', total: 1250 }))).toMatchObject({
      status: 'Unpaid',
      amount: '$12.50',
    });
    expect(toMembershipInvoice(invoice({ status: 'void' }))?.status).toBe('Voided');
    expect(toMembershipInvoice(invoice({ status: 'uncollectible' }))?.status).toBe('Uncollectible');
    expect(
      toMembershipInvoice(
        invoice({
          status_transitions: { finalized_at: null, paid_at: null },
          hosted_invoice_url: null,
          number: null,
        }),
      ),
    ).toMatchObject({ issuedAt: '2026-10-23T19:00:00.000Z', url: null, number: null });
  });

  it('leaves out drafts, which the member never sees', () => {
    expect(toMembershipInvoice(invoice({ status: 'draft' }))).toBeNull();
    expect(toMembershipInvoice(invoice({ status: null }))).toBeNull();
  });
});

describe('listMembershipInvoices', () => {
  it("asks Stripe for the customer's latest invoices and lists them in Stripe's order", async () => {
    const list = vi.fn(async () => ({
      data: [
        invoice({ id: 'in_2', status: 'open' }),
        invoice({ id: 'in_draft', status: 'draft' }),
        invoice(),
      ],
    }));
    const result = await listMembershipInvoices('cus_123', { stripe: reader(list) });
    expect(list).toHaveBeenCalledWith({ customer: 'cus_123', limit: INVOICE_LIMIT });
    expect(INVOICE_LIMIT).toBe(12);
    expect(result.kind).toBe('listed');
    expect(result.kind === 'listed' && result.invoices.map((row) => row.id)).toEqual([
      'in_2',
      'in_1',
    ]);
  });

  it('returns an empty list for a customer with no invoices', async () => {
    const result = await listMembershipInvoices('cus_123', {
      stripe: reader(async () => ({ data: [] })),
    });
    expect(result).toEqual({ kind: 'listed', invoices: [] });
  });

  it('skips quietly when Stripe is not configured', async () => {
    expect(await listMembershipInvoices('cus_123', { stripe: null })).toEqual({
      kind: 'unavailable',
    });
  });

  it('reports a Stripe failure without throwing', async () => {
    const warn = vi.fn();
    const result = await listMembershipInvoices('cus_123', {
      stripe: reader(async () => {
        throw new Error('rate limited');
      }),
      log: { warn },
    });
    expect(result).toEqual({ kind: 'error' });
    expect(warn).toHaveBeenCalledWith(
      '[stripe] Could not list the invoices of cus_123: rate limited',
    );
  });
});
