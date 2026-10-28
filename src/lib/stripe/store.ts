// The Supabase-backed MembershipStore for the webhook route and checkout, on the service role
// client (memberships has no member write policy; Stripe writes through the service role).
//
// Processed event ids live in the settings table under the stripe.event. prefix, one row per
// event: { status: 'processing', received_at } while a delivery holds the claim and
// { status: 'done', completed_at } once its handler returned. settings.key is the primary key, so
// the insert is an atomic claim and a unique violation means the id is known: done, in progress,
// or abandoned by a delivery that was cut off, which a claim older than STALE_EVENT_CLAIM_MS
// shows. settings_get never returns stripe.* keys and the table is admin only, so the rows are
// invisible to the site, and the nightly reconcile cron prunes rows older than Stripe's retry
// window (src/app/api/cron/reconcile). A dedicated stripe_events table would be tidier and is a
// later migration.

import 'server-only';

import { sendEmail, type EmailMessage, type SendEmailResult } from '@/lib/email/send';
import type { AdminSupabaseClient } from '@/lib/supabase/admin';
import type { Json } from '@/lib/supabase/types';

import {
  STALE_EVENT_CLAIM_MS,
  type EventClaim,
  type MembershipStore,
  type MembershipUpsert,
  type OrganizationFlags,
} from './webhook';

export const EVENT_KEY_PREFIX = 'stripe.event.';
const FEATURED_CAP_KEY = 'featured.cap_per_cause';
const UNIQUE_VIOLATION = '23505';

export function eventKey(eventId: string): string {
  return `${EVENT_KEY_PREFIX}${eventId}`;
}

/** The settings row value while a delivery holds the claim. */
export type EventProcessing = { status: 'processing'; received_at: string };
/** The settings row value once the handler has returned. */
export type EventDone = { status: 'done'; completed_at: string };

export type SupabaseMembershipStoreOptions = {
  sendEmail?: (message: EmailMessage) => Promise<SendEmailResult>;
  now?: () => Date;
};

function storeError(action: string, error: { message: string; code?: string }): Error {
  const code = error.code ? ` (${error.code})` : '';
  return new Error(`Could not ${action}${code}: ${error.message}`);
}

function readField(value: Json | undefined, field: string): string | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const found = value[field];
  return typeof found === 'string' ? found : null;
}

export function createSupabaseMembershipStore(
  admin: AdminSupabaseClient,
  options: SupabaseMembershipStoreOptions = {},
): MembershipStore {
  const send = options.sendEmail ?? sendEmail;
  const now = options.now ?? (() => new Date());

  return {
    async getByOrgId(orgId) {
      const { data, error } = await admin
        .from('memberships')
        .select('*')
        .eq('org_id', orgId)
        .maybeSingle();
      if (error) throw storeError('read the membership', error);
      return data;
    },

    async getBySubscriptionId(subscriptionId) {
      const { data, error } = await admin
        .from('memberships')
        .select('*')
        .eq('stripe_subscription_id', subscriptionId)
        .maybeSingle();
      if (error) throw storeError('read the membership', error);
      return data;
    },

    async upsert(values: MembershipUpsert) {
      const { data, error } = await admin
        .from('memberships')
        .upsert(values, { onConflict: 'org_id' })
        .select('*')
        .single();
      if (error) throw storeError('write the membership', error);
      return data;
    },

    async setOrganizationFeatured(orgId, featured) {
      const { error } = await admin.from('organizations').update({ featured }).eq('id', orgId);
      if (error) throw storeError('set featured', error);
    },

    async getOrganizationFlags(orgId): Promise<OrganizationFlags | null> {
      const { data, error } = await admin
        .from('organizations')
        .select('name, founding_partner, featured_comped, cause_areas, claimed_by')
        .eq('id', orgId)
        .maybeSingle();
      if (error) throw storeError('read the organization', error);
      if (!data) return null;
      let contactEmail: string | null = null;
      if (data.claimed_by) {
        const { data: profile, error: profileError } = await admin
          .from('profiles')
          .select('email')
          .eq('id', data.claimed_by)
          .maybeSingle();
        if (profileError) throw storeError('read the claimant', profileError);
        contactEmail = profile?.email ?? null;
      }
      return {
        name: data.name,
        founding_partner: data.founding_partner,
        featured_comped: data.featured_comped,
        cause_areas: data.cause_areas ?? [],
        contact_email: contactEmail,
      };
    },

    async getFeaturedCapPerCause() {
      const { data, error } = await admin.rpc('settings_get', { keys: [FEATURED_CAP_KEY] });
      if (error) throw storeError('read the Featured cap', error);
      const value = data?.find((row) => row.key === FEATURED_CAP_KEY)?.value;
      return typeof value === 'number' ? value : null;
    },

    async countFeaturedByCause(cause) {
      const { count, error } = await admin
        .from('organizations')
        .select('id', { count: 'exact', head: true })
        .eq('featured', true)
        .contains('cause_areas', [cause]);
      if (error) throw storeError('count Featured organizations', error);
      return count ?? 0;
    },

    sendEmail(message) {
      return send(message);
    },

    async claimEvent(eventId): Promise<EventClaim> {
      const key = eventKey(eventId);
      const at = now();
      const claim: EventProcessing = { status: 'processing', received_at: at.toISOString() };
      const { error } = await admin.from('settings').insert({ key, value: claim });
      if (!error) return 'claimed';
      if (error.code !== UNIQUE_VIOLATION) throw storeError('record the event', error);

      // The id is known. Done stays done; a fresh claim belongs to another delivery; an old one
      // was abandoned and is taken over, conditionally on the received_at that was read, so two
      // retries arriving together cannot both win.
      const { data, error: readError } = await admin
        .from('settings')
        .select('value')
        .eq('key', key)
        .maybeSingle();
      if (readError) throw storeError('read the event', readError);
      const stored = data?.value;
      if (readField(stored, 'status') === 'done') return 'done';
      const receivedAt = readField(stored, 'received_at');
      const age = receivedAt === null ? Number.NaN : at.getTime() - Date.parse(receivedAt);
      if (Number.isFinite(age) && age < STALE_EVENT_CLAIM_MS) return 'in_progress';

      let takeover = admin.from('settings').update({ value: claim }).eq('key', key);
      takeover =
        receivedAt === null
          ? takeover.is('value->>received_at', null)
          : takeover.eq('value->>received_at', receivedAt);
      const { data: taken, error: takeError } = await takeover.select('key');
      if (takeError) throw storeError('take over the event', takeError);
      return taken && taken.length > 0 ? 'claimed' : 'in_progress';
    },

    async completeEvent(eventId) {
      const done: EventDone = { status: 'done', completed_at: now().toISOString() };
      const { error } = await admin
        .from('settings')
        .update({ value: done })
        .eq('key', eventKey(eventId));
      if (error) throw storeError('mark the event done', error);
    },

    async releaseEvent(eventId) {
      const { error } = await admin.from('settings').delete().eq('key', eventKey(eventId));
      if (error) throw storeError('release the event', error);
    },
  };
}
