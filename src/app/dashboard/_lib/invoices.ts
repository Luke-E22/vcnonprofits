// The Membership tab's invoice list (SPEC 5.11: plan, renewal date, invoices, Manage billing). The
// organization's most recent Stripe invoices, read live on each visit and never stored: the date,
// the amount, the status in plain words and Stripe's hosted invoice page. Server only, since it
// holds the Stripe client. Without a Stripe key the list is left out quietly, as the prices are.

import 'server-only';

import type Stripe from 'stripe';

import { getStripe } from '@/lib/stripe/client';
import { formatPrice } from '@/lib/stripe/tiers';

/** How many invoices the tab lists, newest first. Manage billing has the rest. */
export const INVOICE_LIMIT = 12;

export interface MembershipInvoice {
  id: string;
  /** The invoice number Stripe prints on it, when it has one. */
  number: string | null;
  /** When the invoice was issued (finalized), as an ISO timestamp. */
  issuedAt: string;
  /** The invoice total: "$240" or "$12.50". */
  amount: string;
  /** The status in plain words. */
  status: string;
  /** Stripe's hosted invoice page, where the member can see, download or pay it. */
  url: string | null;
}

export type InvoiceListResult =
  | { kind: 'listed'; invoices: MembershipInvoice[] }
  /** Stripe is not configured on this site: nothing to list and nothing to say. */
  | { kind: 'unavailable' }
  /** Stripe did not answer. */
  | { kind: 'error' };

/** The one Stripe call this module makes. */
export type InvoiceReader = {
  invoices: {
    list(params: Stripe.InvoiceListParams): PromiseLike<{ data: Stripe.Invoice[] }>;
  };
};

const STATUS_LABELS: Record<string, string> = {
  paid: 'Paid',
  open: 'Unpaid',
  void: 'Voided',
  uncollectible: 'Uncollectible',
};

/** A Stripe invoice as a row of the list, or null for a draft, which the member never sees. */
export function toMembershipInvoice(invoice: Stripe.Invoice): MembershipInvoice | null {
  if (!invoice.id || !invoice.status || invoice.status === 'draft') return null;
  const issued = invoice.status_transitions?.finalized_at ?? invoice.created;
  return {
    id: invoice.id,
    number: invoice.number ?? null,
    issuedAt: new Date(issued * 1000).toISOString(),
    amount: formatPrice(invoice.total, invoice.currency) ?? '',
    status: STATUS_LABELS[invoice.status] ?? 'Unknown',
    url: invoice.hosted_invoice_url ?? null,
  };
}

export interface ListInvoicesOptions {
  /** Defaults to getStripe(); null behaves as a site without a Stripe key. */
  stripe?: InvoiceReader | null;
  log?: Pick<Console, 'warn'>;
}

/** The customer's most recent invoices, newest first. Never throws. */
export async function listMembershipInvoices(
  customerId: string,
  options: ListInvoicesOptions = {},
): Promise<InvoiceListResult> {
  const stripe = options.stripe === undefined ? getStripe() : options.stripe;
  if (!stripe) return { kind: 'unavailable' };
  const log = options.log ?? console;
  try {
    const page = await stripe.invoices.list({ customer: customerId, limit: INVOICE_LIMIT });
    const invoices = page.data
      .map(toMembershipInvoice)
      .filter((invoice): invoice is MembershipInvoice => invoice !== null);
    return { kind: 'listed', invoices };
  } catch (error) {
    const reason = error instanceof Error ? error.message : 'request failed';
    log.warn(`[stripe] Could not list the invoices of ${customerId}: ${reason}`);
    return { kind: 'error' };
  }
}
