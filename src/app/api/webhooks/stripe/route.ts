// POST /api/webhooks/stripe: Stripe events into memberships and organizations.featured (SPEC 8.2).
// The body is read as text because Stripe signs the exact bytes it sent; parsing it first would
// break the signature. Runs on the Node.js runtime for the stripe package and the service role.

import { getStripe } from '@/lib/stripe/client';
import { createSupabaseMembershipStore } from '@/lib/stripe/store';
import { constructEvent, handleEvent } from '@/lib/stripe/webhook';
import { createAdminClient } from '@/lib/supabase/admin';

export const runtime = 'nodejs';

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  const stripe = getStripe();
  const admin = createAdminClient();
  if (!secret || !stripe || !admin) {
    return Response.json({ error: 'Stripe or Supabase is not configured' }, { status: 503 });
  }

  const signature = request.headers.get('stripe-signature');
  const rawBody = await request.text();
  if (!signature) {
    return Response.json({ error: 'Missing Stripe-Signature header' }, { status: 400 });
  }

  let event: ReturnType<typeof constructEvent>;
  try {
    event = constructEvent(rawBody, signature, secret);
  } catch {
    return Response.json({ error: 'Invalid signature' }, { status: 400 });
  }

  const store = createSupabaseMembershipStore(admin);
  try {
    const result = await handleEvent(event, { store, stripe });
    if (!result.handled && result.retry) {
      // Another delivery of this event holds a fresh claim. A non-2xx makes Stripe send it again
      // later, when the claim is done (skipped) or stale (taken over), so the event is never lost.
      return Response.json(
        { received: false, retry: true, reason: result.reason },
        { status: 409 },
      );
    }
    return Response.json({ received: true, ...result });
  } catch (error) {
    // A 500 makes Stripe retry; the event id was released by handleEvent so the retry is processed.
    const reason = error instanceof Error ? error.message : 'Handler failed';
    console.error(`[stripe] ${event.type} ${event.id} failed: ${reason}`);
    return Response.json({ received: false, error: 'Handler failed' }, { status: 500 });
  }
}
