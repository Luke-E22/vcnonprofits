// Fakes for this unit's tests: an in-memory MembershipStore and builders for the Stripe objects
// the handlers read. Nothing here is imported by production code.

import type Stripe from 'stripe';

import type { EmailMessage, SendEmailResult } from '@/lib/email/send';
import type { Membership } from '@/lib/supabase/types';

import type { StripePriceEnv } from './price-ids';
import {
  STALE_EVENT_CLAIM_MS,
  type EventClaim,
  type MembershipStore,
  type MembershipUpsert,
  type OrganizationFlags,
} from './webhook';

export const PRICE_ENV = {
  STRIPE_PRICE_MEMBER_QUARTERLY: 'price_quarterly',
  STRIPE_PRICE_MEMBER_MONTHLY: 'price_monthly',
  STRIPE_PRICE_MEMBER_WEEKLY: 'price_weekly',
  STRIPE_PRICE_FEATURED: 'price_featured',
} satisfies StripePriceEnv;

export const T0 = new Date('2026-10-27T12:00:00Z');
export const HOUR = 60 * 60 * 1000;
export const DAY = 24 * HOUR;
export const YEAR_SECONDS = 365 * 24 * 60 * 60;

export type FakeOrganization = OrganizationFlags & { featured: boolean };

/** What the fake store keeps per claimed event id, in the shape the settings row takes. */
export type FakeEventClaim = { status: 'processing' | 'done'; receivedAt: Date };

export type FakeStore = MembershipStore & {
  memberships: Map<string, Membership>;
  organizations: Map<string, FakeOrganization>;
  emails: EmailMessage[];
  /** Claimed event ids: has() and size work as they did when this was a Set. */
  events: Map<string, FakeEventClaim>;
  cap: number | null;
  clock: { now: Date };
  calls: { upsert: number };
};

export function fakeOrganization(overrides: Partial<FakeOrganization> = {}): FakeOrganization {
  return {
    name: 'Food Share of Ventura County',
    founding_partner: false,
    featured_comped: false,
    cause_areas: ['basic_needs'],
    contact_email: 'director@example.org',
    featured: false,
    ...overrides,
  };
}

export function fakeMembership(overrides: Partial<Membership> = {}): Membership {
  const at = T0.toISOString();
  return {
    id: 'mem_1',
    org_id: 'org_1',
    stripe_customer_id: 'cus_1',
    stripe_subscription_id: 'sub_1',
    tier: 'quarterly',
    status: 'active',
    featured_addon: false,
    posts_per_year: 4,
    current_period_end: new Date(T0.getTime() + 365 * DAY).toISOString(),
    status_changed_at: at,
    created_at: at,
    updated_at: at,
    ...overrides,
  };
}

export type FakeStoreOptions = {
  now?: Date;
  organizations?: Record<string, Partial<FakeOrganization>>;
  memberships?: Membership[];
  cap?: number | null;
};

/** An in-memory store. upsert keeps status_changed_at the way the database trigger does. */
export function fakeStore(options: FakeStoreOptions = {}): FakeStore {
  const clock = { now: options.now ?? T0 };
  const memberships = new Map<string, Membership>();
  for (const membership of options.memberships ?? [])
    memberships.set(membership.org_id, membership);
  const organizations = new Map<string, FakeOrganization>();
  for (const [id, organization] of Object.entries(options.organizations ?? {})) {
    organizations.set(id, fakeOrganization(organization));
  }
  const emails: EmailMessage[] = [];
  const events = new Map<string, FakeEventClaim>();
  const calls = { upsert: 0 };
  let nextId = 1;

  const store: FakeStore = {
    memberships,
    organizations,
    emails,
    events,
    cap: options.cap ?? null,
    clock,
    calls,

    async getByOrgId(orgId) {
      return memberships.get(orgId) ?? null;
    },

    async getBySubscriptionId(subscriptionId) {
      for (const membership of memberships.values()) {
        if (membership.stripe_subscription_id === subscriptionId) return membership;
      }
      return null;
    },

    async upsert(values: MembershipUpsert) {
      calls.upsert += 1;
      const at = clock.now.toISOString();
      const existing = memberships.get(values.org_id);
      // Columns left out keep their stored value, as a PostgREST upsert does.
      const provided = Object.fromEntries(
        Object.entries(values).filter(([, value]) => value !== undefined),
      ) as MembershipUpsert;
      const base: Membership = existing ?? {
        id: `mem_${nextId++}`,
        org_id: values.org_id,
        stripe_customer_id: null,
        stripe_subscription_id: null,
        tier: values.tier,
        status: values.status,
        featured_addon: false,
        posts_per_year: null,
        current_period_end: null,
        status_changed_at: at,
        created_at: at,
        updated_at: at,
      };
      const statusChanged = !existing || existing.status !== values.status;
      const row: Membership = {
        ...base,
        ...provided,
        status_changed_at: statusChanged ? at : base.status_changed_at,
        updated_at: at,
      };
      memberships.set(values.org_id, row);
      return row;
    },

    async setOrganizationFeatured(orgId, featured) {
      const organization = organizations.get(orgId);
      if (organization) organization.featured = featured;
    },

    async getOrganizationFlags(orgId) {
      const organization = organizations.get(orgId);
      if (!organization) return null;
      return {
        name: organization.name,
        founding_partner: organization.founding_partner,
        featured_comped: organization.featured_comped,
        cause_areas: [...organization.cause_areas],
        contact_email: organization.contact_email,
      };
    },

    async getFeaturedCapPerCause() {
      return store.cap;
    },

    async countFeaturedByCause(cause) {
      let count = 0;
      for (const organization of organizations.values()) {
        if (organization.featured && organization.cause_areas.includes(cause)) count += 1;
      }
      return count;
    },

    async sendEmail(message) {
      emails.push(message);
      const result: SendEmailResult = { sent: true, id: `email_${emails.length}` };
      return result;
    },

    async claimEvent(eventId): Promise<EventClaim> {
      const existing = events.get(eventId);
      if (existing?.status === 'done') return 'done';
      if (existing && clock.now.getTime() - existing.receivedAt.getTime() < STALE_EVENT_CLAIM_MS) {
        return 'in_progress';
      }
      events.set(eventId, { status: 'processing', receivedAt: clock.now });
      return 'claimed';
    },

    async completeEvent(eventId) {
      const existing = events.get(eventId);
      if (existing) existing.status = 'done';
    },

    async releaseEvent(eventId) {
      events.delete(eventId);
    },
  };
  return store;
}

export type FakeCustomerInput = { id?: string; email?: string | null; deleted?: boolean };

/** A Stripe customer (or a deleted one) as customers.retrieve returns it. */
export function fakeCustomer(
  input: FakeCustomerInput = {},
): Stripe.Customer | Stripe.DeletedCustomer {
  const id = input.id ?? 'cus_1';
  if (input.deleted) return { id, object: 'customer', deleted: true } as Stripe.DeletedCustomer;
  const customer = {
    id,
    object: 'customer',
    email: input.email === undefined ? 'billing@example.org' : input.email,
  };
  return customer as unknown as Stripe.Customer;
}

export type FakeSubscriptionInput = {
  id?: string;
  customer?: string;
  status?: Stripe.Subscription.Status;
  priceIds?: string[];
  periodEnd?: Date;
  metadata?: Record<string, string>;
  cancelAtPeriodEnd?: boolean;
};

export function fakeSubscription(input: FakeSubscriptionInput = {}): Stripe.Subscription {
  const periodEnd = Math.floor(
    (input.periodEnd ?? new Date(T0.getTime() + 365 * DAY)).getTime() / 1000,
  );
  const items = (input.priceIds ?? ['price_quarterly']).map((priceId, index) => ({
    id: `si_${index + 1}`,
    object: 'subscription_item',
    price: { id: priceId, object: 'price' },
    current_period_end: periodEnd,
    current_period_start: periodEnd - YEAR_SECONDS,
    quantity: 1,
  }));
  const subscription = {
    id: input.id ?? 'sub_1',
    object: 'subscription',
    customer: input.customer ?? 'cus_1',
    status: input.status ?? 'active',
    cancel_at_period_end: input.cancelAtPeriodEnd ?? false,
    metadata: input.metadata ?? {},
    items: { object: 'list', data: items, has_more: false, url: '/v1/subscription_items' },
  };
  return subscription as unknown as Stripe.Subscription;
}

export type FakeSessionInput = {
  id?: string;
  orgId?: string | null;
  subscription?: string | Stripe.Subscription | null;
  customer?: string | null;
  email?: string | null;
  mode?: string;
  metadata?: Record<string, string>;
};

export function fakeSession(input: FakeSessionInput = {}): Stripe.Checkout.Session {
  const email = input.email === undefined ? 'treasurer@example.org' : input.email;
  const session = {
    id: input.id ?? 'cs_1',
    object: 'checkout.session',
    mode: input.mode ?? 'subscription',
    client_reference_id: input.orgId === undefined ? 'org_1' : input.orgId,
    subscription: input.subscription === undefined ? 'sub_1' : input.subscription,
    customer: input.customer === undefined ? 'cus_1' : input.customer,
    customer_email: null,
    customer_details: email ? { email } : null,
    metadata: input.metadata ?? { org_id: 'org_1', user_id: 'user_1', tier: 'quarterly' },
  };
  return session as unknown as Stripe.Checkout.Session;
}

export type FakeInvoiceInput = {
  id?: string;
  subscriptionId?: string | null;
  customer?: string;
  email?: string | null;
};

export function fakeInvoice(input: FakeInvoiceInput = {}): Stripe.Invoice {
  const invoice = {
    id: input.id ?? 'in_1',
    object: 'invoice',
    customer: input.customer ?? 'cus_1',
    customer_email: input.email === undefined ? 'treasurer@example.org' : input.email,
    parent:
      input.subscriptionId === null
        ? null
        : {
            type: 'subscription_details',
            quote_details: null,
            subscription_details: { subscription: input.subscriptionId ?? 'sub_1', metadata: null },
          },
  };
  return invoice as unknown as Stripe.Invoice;
}

export function fakeEvent(
  type: string,
  object: unknown,
  options: { id?: string; previous?: unknown } = {},
): Stripe.Event {
  const event = {
    id: options.id ?? `evt_${type.replace(/\W/g, '_')}_1`,
    object: 'event',
    type,
    data: { object, previous_attributes: options.previous },
    created: Math.floor(T0.getTime() / 1000),
    livemode: false,
    api_version: null,
    pending_webhooks: 1,
    request: null,
  };
  return event as unknown as Stripe.Event;
}
