import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { handleStripeEvent, holdErrorResponse, type StripeEventDeps } from '@/lib/stripe-webhook';
import type { CheckoutApplyResult, StripeEventClaim } from '@/types';

const PAYMENT = '00000000-0000-4000-8000-000000000101';

function sessionEvent(type: string, overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Event {
  const session = {
    id: 'cs_test_1',
    object: 'checkout.session',
    payment_intent: 'pi_test_1',
    payment_status: 'paid',
    status: 'complete',
    amount_total: 10350000,
    currency: 'usd',
    customer_email: 'buyer@example.test',
    customer_details: { email: 'buyer@example.test' },
    metadata: { kind: 'direct_buy', listing_id: '00000000-0000-4000-8000-0000000000aa', lead_reference: 'RL-2026-00077', hold_id: '00000000-0000-4000-8000-000000000001' },
    ...overrides,
  };
  return { id: 'evt_test_1', type, data: { object: session } } as unknown as Stripe.Event;
}

function applied(overrides: Partial<CheckoutApplyResult> = {}): CheckoutApplyResult {
  return {
    ignored: false,
    payment_id: PAYMENT,
    kind: 'direct_buy',
    listing_id: '00000000-0000-4000-8000-0000000000aa',
    listing_title: 'Test watch',
    previous_status: null,
    status: 'paid',
    changed: true,
    hold: { hold_id: '00000000-0000-4000-8000-000000000001', status: 'converted', conflict: false },
    needs_attention: null,
    ...overrides,
  };
}

function setup(options: { begin?: StripeEventClaim; apply?: CheckoutApplyResult | null; applyError?: string; claim?: (target: string) => boolean; sendOk?: boolean } = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> }> = [];
  const writes: string[] = [];
  const rpc = vi.fn(async (fn: string, args: Record<string, unknown>) => {
    calls.push({ fn, args });
    switch (fn) {
      case 'stripe_event_begin':
        return { data: options.begin ?? 'process', error: null };
      case 'apply_checkout_session':
        return options.applyError ? { data: null, error: { message: options.applyError } } : { data: options.apply === undefined ? applied() : options.apply, error: null };
      case 'claim_notification':
        return { data: options.claim ? options.claim(String(args.p_target)) : true, error: null };
      default:
        return { data: null, error: null };
    }
  });
  const from = vi.fn((table: string) => {
    writes.push(table);
    const chain = { update: () => chain, eq: async () => ({ error: null }) };
    return chain;
  });
  const send = vi.fn(async () => (options.sendOk === false ? { ok: false, delivered: false, error: 'provider down' } : { ok: true, delivered: true }));
  const deps = { db: { rpc, from }, send } as unknown as StripeEventDeps;
  const named = (fn: string) => calls.filter((call) => call.fn === fn);
  const templates = () => send.mock.calls.map((call) => (call as unknown as [{ template?: string }])[0].template);
  return { deps, rpc, from, send, calls, named, writes, templates };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

describe('handleStripeEvent', () => {
  it('answers a fully handled redelivery as a duplicate and does nothing else', async () => {
    const t = setup({ begin: 'done' });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(result).toEqual({ httpStatus: 200, body: { received: true, duplicate: true } });
    expect(t.calls.map((call) => call.fn)).toEqual(['stripe_event_begin']);
    expect(t.from).not.toHaveBeenCalled();
    expect(t.send).not.toHaveBeenCalled();
  });

  it('answers 409 while another delivery of the event is being handled', async () => {
    const t = setup({ begin: 'busy' });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(result).toEqual({ httpStatus: 409, body: { error: 'Event is being processed.' } });
    expect(t.calls).toHaveLength(1);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('records a paid session in one call, emails the desk once and finishes the event', async () => {
    const t = setup();
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(result).toEqual({ httpStatus: 200, body: { received: true } });
    expect(t.named('apply_checkout_session')[0].args).toMatchObject({
      p_session_id: 'cs_test_1',
      p_payment_intent_id: 'pi_test_1',
      p_outcome: 'paid',
      p_buyer_email: 'buyer@example.test',
      p_amount_total: 103500,
      p_currency: 'usd',
    });
    expect(t.templates()).toEqual(['payment_notification']);
    expect(t.named('stripe_event_finish')[0].args).toEqual({ p_event_id: 'evt_test_1', p_ok: true, p_error: null });
    // Every database side effect is inside apply_checkout_session: no direct table writes.
    expect(t.from).not.toHaveBeenCalled();
  });

  it('records an unpaid completed session (bank transfer) as pending', async () => {
    const t = setup({ apply: applied({ status: 'pending' }) });
    await handleStripeEvent(sessionEvent('checkout.session.completed', { payment_status: 'unpaid' }), t.deps);
    expect(t.named('apply_checkout_session')[0].args.p_outcome).toBe('pending');
  });

  it.each([
    ['checkout.session.async_payment_succeeded', 'paid'],
    ['checkout.session.async_payment_failed', 'failed'],
    ['checkout.session.expired', 'expired'],
  ])('%s records %s', async (type, outcome) => {
    const t = setup();
    await handleStripeEvent(sessionEvent(type), t.deps);
    expect(t.named('apply_checkout_session')[0].args.p_outcome).toBe(outcome);
  });

  it('sends no email for a late "completed (unpaid)" after the payment was already paid', async () => {
    const t = setup({ apply: applied({ previous_status: 'paid', status: 'paid', changed: false }), claim: () => false });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed', { payment_status: 'unpaid' }), t.deps);
    expect(result.httpStatus).toBe(200);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('sends exactly one admin email for a double sale, and never refunds', async () => {
    const t = setup({ apply: applied({ hold: { hold_id: null, status: null, conflict: true }, needs_attention: 'double_sale_refund_required' }) });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(result.httpStatus).toBe(200);
    expect(t.templates().filter((template) => template === 'payment_conflict')).toHaveLength(1);
    expect(t.named('claim_notification').map((call) => call.args.p_target)).toEqual(['payment', 'payment_attention']);
    expect(t.from).not.toHaveBeenCalled();
  });

  it('does not repeat the double-sale email once it has been claimed', async () => {
    const t = setup({
      apply: applied({ changed: false, needs_attention: 'double_sale_refund_required' }),
      claim: () => false,
    });
    await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('ignores a session that is not a platform payment', async () => {
    const t = setup({ apply: applied({ ignored: true, payment_id: null }) });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed', { metadata: {} }), t.deps);
    expect(result.httpStatus).toBe(200);
    expect(t.named('claim_notification')).toHaveLength(0);
    expect(t.send).not.toHaveBeenCalled();
  });

  it('records the failure and answers 500 when the database step fails, so Stripe retries', async () => {
    const t = setup({ applyError: 'deadlock detected' });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), t.deps);
    expect(result).toEqual({ httpStatus: 500, body: { error: 'Handler failed.' } });
    expect(t.named('stripe_event_finish')[0].args).toMatchObject({ p_event_id: 'evt_test_1', p_ok: false });
    expect(String(t.named('stripe_event_finish')[0].args.p_error)).toContain('deadlock detected');
    expect(t.send).not.toHaveBeenCalled();
  });

  it('gives the claim back when the email fails, and the retry sends it once', async () => {
    const first = setup({ sendOk: false });
    const failed = await handleStripeEvent(sessionEvent('checkout.session.completed'), first.deps);
    expect(failed.httpStatus).toBe(500);
    expect(first.named('release_notification')[0].args).toEqual({ p_target: 'payment', p_id: PAYMENT });
    expect(first.named('stripe_event_finish')[0].args).toMatchObject({ p_ok: false });

    // Stripe's retry: the payment is unchanged, the released claim succeeds again, the email goes out once.
    const retry = setup({ apply: applied({ previous_status: 'paid', changed: false }) });
    const result = await handleStripeEvent(sessionEvent('checkout.session.completed'), retry.deps);
    expect(result.httpStatus).toBe(200);
    expect(retry.send).toHaveBeenCalledTimes(1);
  });

  it('records a full refund through record_charge_refund (which also releases a refunded deposit hold)', async () => {
    const t = setup();
    const event = { id: 'evt_refund', type: 'charge.refunded', data: { object: { payment_intent: 'pi_test_1', refunded: true } } } as unknown as Stripe.Event;
    const result = await handleStripeEvent(event, t.deps);
    expect(result.httpStatus).toBe(200);
    expect(t.named('record_charge_refund').map((call) => call.args)).toEqual([{ p_payment_intent_id: 'pi_test_1', p_event_id: 'evt_refund' }]);
    expect(t.writes).toEqual([]);
    expect(t.named('stripe_event_finish')[0].args).toMatchObject({ p_ok: true });
  });

  it('ignores a partial refund', async () => {
    const t = setup();
    const event = { id: 'evt_part', type: 'charge.refunded', data: { object: { payment_intent: 'pi_test_1', refunded: false } } } as unknown as Stripe.Event;
    expect((await handleStripeEvent(event, t.deps)).httpStatus).toBe(200);
    expect(t.named('record_charge_refund')).toHaveLength(0);
  });

  it('answers 500 so Stripe retries when the refund cannot be recorded', async () => {
    const t = setup();
    t.rpc.mockImplementation(async (fn: string) =>
      fn === 'record_charge_refund' ? { data: null, error: { message: 'connection reset' } } : { data: fn === 'stripe_event_begin' ? 'process' : null, error: null },
    );
    const event = { id: 'evt_refund', type: 'charge.refunded', data: { object: { payment_intent: 'pi_test_1', refunded: true } } } as unknown as Stripe.Event;
    expect((await handleStripeEvent(event, t.deps)).httpStatus).toBe(500);
  });
});

describe('holdErrorResponse', () => {
  it('maps PT409 to 409 with reserved_until from details and the UK time', () => {
    expect(holdErrorResponse({ code: 'PT409', message: 'reserved', details: '2026-07-01T09:30:00Z' })).toEqual({
      status: 409,
      body: {
        error: 'This item is reserved by another buyer until 10:30 on 1 July 2026. Our concierge can tell you if it becomes available.',
        reserved_until: '2026-07-01T09:30:00Z',
      },
    });
  });
  it('maps PT409 without an end (bank transfer pending) to the short message', () => {
    expect(holdErrorResponse({ code: 'PT409', message: 'reserved', details: '' })).toEqual({ status: 409, body: { error: 'This item is reserved by another buyer.' } });
  });
  it('maps PT410 to 410 and PT429 to 429', () => {
    expect(holdErrorResponse({ code: 'PT410', message: 'sold' })).toEqual({ status: 410, body: { error: 'This item has been sold.' } });
    expect(holdErrorResponse({ code: 'PT429', message: 'limit' }).status).toBe(429);
  });
  it('never shows an unknown database message to the buyer', () => {
    const answer = holdErrorResponse({ code: 'XX000', message: 'relation "listing_holds" does not exist' });
    expect(answer.status).toBe(500);
    expect(answer.body.error).not.toContain('listing_holds');
  });
});
