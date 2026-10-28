// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getStripeMock = vi.hoisted(() => vi.fn());
const createAdminClientMock = vi.hoisted(() => vi.fn());
const constructEventMock = vi.hoisted(() => vi.fn());
const handleEventMock = vi.hoisted(() => vi.fn());
const createStoreMock = vi.hoisted(() => vi.fn(() => ({ fake: 'store' })));

vi.mock('@/lib/stripe/client', () => ({ getStripe: getStripeMock }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: createAdminClientMock }));
vi.mock('@/lib/stripe/store', () => ({ createSupabaseMembershipStore: createStoreMock }));
vi.mock('@/lib/stripe/webhook', () => ({
  constructEvent: constructEventMock,
  handleEvent: handleEventMock,
}));

import { POST, runtime } from './route';

const ORIGINAL_SECRET = process.env.STRIPE_WEBHOOK_SECRET;
const EVENT = { id: 'evt_1', type: 'invoice.payment_failed' };

function post(body = '{"id":"evt_1"}', signature: string | null = 't=1,v1=abc') {
  const headers = new Headers({ 'content-type': 'application/json' });
  if (signature) headers.set('stripe-signature', signature);
  return new Request('http://localhost:3300/api/webhooks/stripe', {
    method: 'POST',
    body,
    headers,
  });
}

beforeEach(() => {
  process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
  getStripeMock.mockReset().mockReturnValue({ fake: 'stripe' });
  createAdminClientMock.mockReset().mockReturnValue({ fake: 'admin' });
  createStoreMock.mockClear();
  constructEventMock.mockReset().mockReturnValue(EVENT);
  handleEventMock.mockReset().mockResolvedValue({
    handled: true,
    action: 'invoice.payment_failed',
    orgId: 'org_1',
    featured: true,
  });
});

afterEach(() => {
  if (ORIGINAL_SECRET === undefined) delete process.env.STRIPE_WEBHOOK_SECRET;
  else process.env.STRIPE_WEBHOOK_SECRET = ORIGINAL_SECRET;
});

describe('POST /api/webhooks/stripe', () => {
  it('runs on the Node.js runtime', () => {
    expect(runtime).toBe('nodejs');
  });

  it('returns 503 when Stripe is not configured', async () => {
    getStripeMock.mockReturnValue(null);
    const response = await POST(post());
    expect(response.status).toBe(503);
    expect(constructEventMock).not.toHaveBeenCalled();
  });

  it('returns 503 when the webhook secret or Supabase is missing', async () => {
    delete process.env.STRIPE_WEBHOOK_SECRET;
    expect((await POST(post())).status).toBe(503);
    process.env.STRIPE_WEBHOOK_SECRET = 'whsec_test';
    createAdminClientMock.mockReturnValue(null);
    expect((await POST(post())).status).toBe(503);
    expect(handleEventMock).not.toHaveBeenCalled();
  });

  it('returns 400 without a signature header', async () => {
    const response = await POST(post('{}', null));
    expect(response.status).toBe(400);
    expect(constructEventMock).not.toHaveBeenCalled();
  });

  it('returns 400 on a bad signature', async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature for payload');
    });
    const response = await POST(post());
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Invalid signature' });
    expect(handleEventMock).not.toHaveBeenCalled();
  });

  it('verifies the raw body and answers 200 with the handler result', async () => {
    const response = await POST(post('{"id":"evt_1","object":"event"}', 't=1,v1=good'));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      received: true,
      handled: true,
      action: 'invoice.payment_failed',
      orgId: 'org_1',
      featured: true,
    });
    expect(constructEventMock).toHaveBeenCalledWith(
      '{"id":"evt_1","object":"event"}',
      't=1,v1=good',
      'whsec_test',
    );
    expect(createStoreMock).toHaveBeenCalledWith({ fake: 'admin' });
    expect(handleEventMock).toHaveBeenCalledWith(EVENT, {
      store: { fake: 'store' },
      stripe: { fake: 'stripe' },
    });
  });

  it('answers 409 when another delivery holds the event, so Stripe sends it again', async () => {
    handleEventMock.mockResolvedValue({
      handled: false,
      reason: 'Event evt_1 is being handled by another delivery',
      retry: true,
    });
    const response = await POST(post());
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({
      received: false,
      retry: true,
      reason: 'Event evt_1 is being handled by another delivery',
    });
  });

  it('answers 200 for an event that was already handled', async () => {
    handleEventMock.mockResolvedValue({
      handled: false,
      reason: 'Event evt_1 was already handled',
    });
    const response = await POST(post());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      received: true,
      handled: false,
      reason: 'Event evt_1 was already handled',
    });
  });

  it('answers 500 without throwing when the handler fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    handleEventMock.mockRejectedValue(new Error('database unavailable'));
    const response = await POST(post());
    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ received: false, error: 'Handler failed' });
    expect(error).toHaveBeenCalledTimes(1);
    expect(String(error.mock.calls[0][0])).toContain('evt_1');
    error.mockRestore();
  });
});
