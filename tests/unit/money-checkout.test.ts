import { existsSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type Stripe from 'stripe';
import { CHECKOUT_MESSAGES, listingPaymentIntentData, startHeldCheckout, type HeldCheckoutDeps, type HeldCheckoutInput } from '@/lib/checkout-holds';
import { closeAuctionArgs } from '@/lib/auction-close';
import { FEES } from '@/lib/constants';
import type { LeadResult } from '@/lib/leads';
import type { Listing, ReserveResult } from '@/types';

// Module fakes for the checkout route tests below (no Stripe, no database, no email).
const routeFakes = vi.hoisted(() => ({
  stripe: null as unknown,
  listing: null as Record<string, unknown> | null,
  serviceRpc: (() => {}) as (...args: unknown[]) => unknown,
  submitLead: (() => {}) as (...args: unknown[]) => unknown,
  sessionClient: null as unknown,
  fxLive: true,
}));
vi.mock('next/server', async (importOriginal) => ({ ...(await importOriginal<typeof import('next/server')>()), after: () => {} }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => true, clientIp: () => '203.0.113.9' }));
vi.mock('@/lib/supabase/actor', () => ({ getWriteClient: async () => ({ client: {}, userId: null }) }));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: async () => routeFakes.sessionClient }));
vi.mock('@/lib/auth', () => ({ getSessionContext: async () => null }));
vi.mock('@/lib/fx', () => ({
  getRates: async () => ({ rates: { USD: 1, GBP: 0.79, EUR: 0.905, CHF: 0.838, CNY: 6.67, AED: 3.6725, SAR: 3.75 }, live: routeFakes.fxLive, asOf: '2026-11-23' }),
}));
vi.mock('@/lib/leads', () => ({ submitLead: (...args: unknown[]) => routeFakes.submitLead(...args), sendLeadEmails: async () => {} }));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({ rpc: (...args: unknown[]) => routeFakes.serviceRpc(...args), from: () => ({}) }) }));
vi.mock('@/lib/supabase/public', () => {
  const query = {
    select: () => query,
    eq: () => query,
    maybeSingle: async () => ({ data: routeFakes.listing, error: null }),
  };
  return { getPublicClient: () => ({ from: () => query }) };
});
vi.mock('@/lib/stripe', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/stripe')>()), getStripe: () => routeFakes.stripe }));

const NOW = Date.parse('2026-11-23T12:00:00Z');
const HOLD = '00000000-0000-4000-8000-000000000001';
const HOLD_2 = '00000000-0000-4000-8000-000000000002';

const input: HeldCheckoutInput = {
  listingId: '00000000-0000-4000-8000-0000000000aa',
  kind: 'direct_buy',
  email: 'buyer@example.test',
  userId: null,
  ip: '203.0.113.9',
};

function hold(overrides: Partial<ReserveResult> = {}): ReserveResult {
  return { hold_id: HOLD, expires_at: '2026-11-23T12:40:00Z', created_at: new Date(NOW).toISOString(), existing: false, stripe_session_id: null, ...overrides };
}

function session(overrides: Partial<Stripe.Checkout.Session> = {}): Stripe.Checkout.Session {
  return {
    id: 'cs_test_new',
    url: 'https://checkout.stripe.test/new',
    status: 'open',
    payment_status: 'unpaid',
    expires_at: Math.floor(NOW / 1000) + FEES.checkoutSessionMinutes * 60,
    metadata: { lead_reference: 'RL-2026-00077' },
    ...overrides,
  } as Stripe.Checkout.Session;
}

type RpcAnswer = { data: unknown; error: { code?: string; message: string; details?: string | null } | null };

function setup(options: {
  reserve?: RpcAnswer[];
  attach?: RpcAnswer;
  retrieve?: Stripe.Checkout.Session | Error;
  register?: LeadResult;
  createSession?: Stripe.Checkout.Session | Error;
  rateLimit?: boolean;
} = {}) {
  const order: string[] = [];
  const reserveAnswers = [...(options.reserve ?? [{ data: hold(), error: null }])];
  const rpc = vi.fn(async (fn: string, args?: Record<string, unknown>) => {
    order.push(fn);
    if (fn === 'reserve_listing') return reserveAnswers.shift() ?? { data: hold(), error: null };
    if (fn === 'attach_hold_session') return options.attach ?? { data: true, error: null };
    void args;
    return { data: null, error: null };
  });
  const retrieve = vi.fn(async () => {
    order.push('sessions.retrieve');
    if (options.retrieve instanceof Error) throw options.retrieve;
    return options.retrieve ?? session();
  });
  const expire = vi.fn(async () => {
    order.push('sessions.expire');
    return session({ status: 'expired' });
  });
  const register = vi.fn(async (): Promise<LeadResult> => {
    order.push('register');
    return (
      options.register ?? {
        ok: true,
        receipt: { id: 'lead-1', reference: 'RL-2026-00077', protection_expires_at: '2027-11-23T00:00:00Z', lead_fee_tier_gbp: 0, dealer_name: null, dealer_whatsapp: null },
      }
    );
  });
  const createSession = vi.fn(async () => {
    order.push('createSession');
    if (options.createSession instanceof Error) throw options.createSession;
    return options.createSession ?? session();
  });
  const rateLimit = vi.fn(async () => {
    order.push('rateLimit');
    return options.rateLimit ?? true;
  });
  const deps: HeldCheckoutDeps = {
    db: { rpc } as unknown as HeldCheckoutDeps['db'],
    sessions: { retrieve, expire } as unknown as HeldCheckoutDeps['sessions'],
    register,
    createSession,
    rateLimit,
    offlineMessage: (reference) => `Registered as ${reference}; the concierge will send payment instructions.`,
    now: () => NOW,
  };
  const calls = (fn: string) => rpc.mock.calls.filter((call) => call[0] === fn);
  return { deps, order, rpc, calls, retrieve, expire, register, createSession, rateLimit };
}

beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('startHeldCheckout', () => {
  it('reserves before registering the lead, then opens and attaches the payment page', async () => {
    const t = setup();
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 200, body: { url: 'https://checkout.stripe.test/new', reference: 'RL-2026-00077' } });
    expect(t.order).toEqual(['reserve_listing', 'rateLimit', 'register', 'createSession', 'attach_hold_session']);
    expect(t.calls('reserve_listing')[0][1]).toEqual({
      p_listing_id: input.listingId,
      p_kind: 'direct_buy',
      p_buyer_email: 'buyer@example.test',
      p_buyer_id: null,
      p_minutes: FEES.checkoutHoldMinutes,
    });
    expect(t.createSession).toHaveBeenCalledWith({ holdId: HOLD, reference: 'RL-2026-00077' });
    expect(t.calls('attach_hold_session')[0][1]).toEqual({
      p_hold_id: HOLD,
      p_session_id: 'cs_test_new',
      p_session_expires_at: new Date(NOW + FEES.checkoutSessionMinutes * 60_000).toISOString(),
    });
    expect(t.calls('release_listing_hold')).toHaveLength(0);
  });

  it('maps a hold by another buyer to 409 with the expiry and UK time', async () => {
    const t = setup({ reserve: [{ data: null, error: { code: 'PT409', message: 'reserved', details: '2026-11-23T14:05:00+00:00' } }] });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer.status).toBe(409);
    expect(answer.body).toEqual({
      error: 'This item is reserved by another buyer until 14:05 on 23 November 2026. Our concierge can tell you if it becomes available.',
      reserved_until: '2026-11-23T14:05:00+00:00',
    });
    expect(t.register).not.toHaveBeenCalled();
  });

  it('resumes an open payment page instead of opening a second one', async () => {
    const t = setup({
      reserve: [{ data: hold({ existing: true, stripe_session_id: 'cs_test_open' }), error: null }],
      retrieve: session({ id: 'cs_test_open', url: 'https://checkout.stripe.test/open', metadata: { lead_reference: 'RL-2026-00011' } }),
    });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 200, body: { url: 'https://checkout.stripe.test/open', reference: 'RL-2026-00011', resumed: true } });
    expect(t.register).not.toHaveBeenCalled();
    expect(t.createSession).not.toHaveBeenCalled();
  });

  it('treats a second click within two minutes as "being prepared"', async () => {
    const t = setup({ reserve: [{ data: hold({ existing: true, created_at: new Date(NOW - 30_000).toISOString() }), error: null }] });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 409, body: { error: CHECKOUT_MESSAGES.preparing } });
    expect(answer.body.error).toBe('Your payment page is being prepared. Please wait a moment and try again.');
    expect(t.calls('release_listing_hold')).toHaveLength(0);
    expect(t.register).not.toHaveBeenCalled();
  });

  it('answers "bank transfer awaited" for a completed unpaid session and keeps the hold', async () => {
    const t = setup({
      reserve: [{ data: hold({ existing: true, stripe_session_id: 'cs_test_bank' }), error: null }],
      retrieve: session({ id: 'cs_test_bank', status: 'complete', payment_status: 'unpaid', url: null }),
    });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 409, body: { error: CHECKOUT_MESSAGES.bankTransferAwaited } });
    expect(t.calls('release_listing_hold')).toHaveLength(0);
  });

  it('releases a hold whose session expired and reserves again once', async () => {
    const t = setup({
      reserve: [
        { data: hold({ hold_id: HOLD_2, existing: true, stripe_session_id: 'cs_test_old' }), error: null },
        { data: hold(), error: null },
      ],
      retrieve: session({ id: 'cs_test_old', status: 'expired', url: null }),
    });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer.status).toBe(200);
    expect(t.calls('reserve_listing')).toHaveLength(2);
    expect(t.calls('release_listing_hold').map((call) => call[1])).toEqual([{ p_hold_id: HOLD_2 }]);
    expect(t.order.indexOf('release_listing_hold')).toBeLessThan(t.order.lastIndexOf('reserve_listing'));
  });

  it('releases a stale hold without a session (older than two minutes) and reserves again', async () => {
    const t = setup({
      reserve: [
        { data: hold({ hold_id: HOLD_2, existing: true, created_at: new Date(NOW - 5 * 60_000).toISOString() }), error: null },
        { data: hold(), error: null },
      ],
    });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer.status).toBe(200);
    expect(t.calls('release_listing_hold').map((call) => call[1])).toEqual([{ p_hold_id: HOLD_2 }]);
  });

  it('reserves again only once', async () => {
    const stale = { data: hold({ existing: true, stripe_session_id: 'cs_test_old' }), error: null };
    const t = setup({ reserve: [stale, stale, stale], retrieve: session({ status: 'expired', url: null }) });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 409, body: { error: CHECKOUT_MESSAGES.preparing } });
    expect(t.calls('reserve_listing')).toHaveLength(2);
    expect(t.calls('release_listing_hold')).toHaveLength(1);
  });

  it('releases the hold and answers off-line when the session cannot be created', async () => {
    const t = setup({ createSession: new Error('Stripe is down') });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 200, body: { reference: 'RL-2026-00077', message: 'Registered as RL-2026-00077; the concierge will send payment instructions.' } });
    expect(t.calls('release_listing_hold').map((call) => call[1])).toEqual([{ p_hold_id: HOLD }]);
  });

  it('releases the hold when the lead cannot be registered', async () => {
    const t = setup({ register: { ok: false, status: 429, error: 'Too many requests. Please wait a moment and try again.' } });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 429, body: { error: 'Too many requests. Please wait a moment and try again.' } });
    expect(t.calls('release_listing_hold')).toHaveLength(1);
    expect(t.createSession).not.toHaveBeenCalled();
  });

  it('releases and answers 429 when a connection starts a fourth new hold within the hour', async () => {
    const t = setup({ rateLimit: false });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 429, body: { error: CHECKOUT_MESSAGES.tooManyHolds } });
    expect(t.rateLimit).toHaveBeenCalledWith('hold:ip:203.0.113.9', 3, 3600);
    expect(t.calls('release_listing_hold')).toHaveLength(1);
    expect(t.register).not.toHaveBeenCalled();
  });

  it('does not count an auction settlement against the per-connection hold limit', async () => {
    const t = setup({ rateLimit: false });
    const answer = await startHeldCheckout(t.deps, { ...input, kind: 'auction_settlement', userId: '00000000-0000-4000-8000-0000000000bb' });
    expect(answer.status).toBe(200);
    expect(t.rateLimit).not.toHaveBeenCalled();
  });

  it('does not count a resumed hold against the per-connection hold limit', async () => {
    const t = setup({ reserve: [{ data: hold({ existing: true, stripe_session_id: 'cs_test_open' }), error: null }], rateLimit: false });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer.status).toBe(200);
    expect(t.rateLimit).not.toHaveBeenCalled();
  });

  it('expires the extra session when another request attached first', async () => {
    const t = setup({ attach: { data: false, error: null } });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer).toEqual({ status: 409, body: { error: CHECKOUT_MESSAGES.preparing } });
    expect(t.expire).toHaveBeenCalledWith('cs_test_new');
    expect(t.calls('release_listing_hold')).toHaveLength(0);
  });

  it('expires the session, releases the hold and answers off-line when attaching fails', async () => {
    const t = setup({ attach: { data: null, error: { message: 'connection reset' } } });
    const answer = await startHeldCheckout(t.deps, input);
    expect(answer.body).toMatchObject({ reference: 'RL-2026-00077' });
    expect(t.expire).toHaveBeenCalledWith('cs_test_new');
    expect(t.calls('release_listing_hold')).toHaveLength(1);
  });

  it('maps "sold" and "another item reserved" from reserve_listing', async () => {
    const sold = setup({ reserve: [{ data: null, error: { code: 'PT410', message: 'sold' } }] });
    expect(await startHeldCheckout(sold.deps, input)).toEqual({ status: 410, body: { error: 'This item has been sold.' } });
    const other = setup({ reserve: [{ data: null, error: { code: 'PT429', message: 'another hold' } }] });
    expect(await startHeldCheckout(other.deps, input)).toEqual({
      status: 429,
      body: { error: 'You already have another item reserved. Please complete that payment first, or try again once its reservation ends.' },
    });
  });
});

// The route imports lib/supabase/actor.ts (area C). Until that file is merged these route tests are
// skipped; startHeldCheckout above covers the hold algorithm on its own.
const actorMerged = existsSync(path.resolve(__dirname, '../../lib/supabase/actor.ts'));

describe.skipIf(!actorMerged)('POST /api/stripe/checkout off-line answers take no hold', () => {
  const listing: Partial<Listing> = {
    id: input.listingId,
    dealer_id: null,
    title: 'Test watch',
    slug: 'test-watch',
    vertical: 'horology',
    public_price_usd: 100000,
    price_on_request: false,
    sale_mode: 'direct_buy',
    deposit_amount_usd: 0,
    country: 'Switzerland',
    city: 'Geneva',
    is_showcase: false,
    moderation_status: 'approved',
  };
  const serviceRpc = vi.fn(async () => ({ data: null, error: null }));
  const submitLead = vi.fn(async () => ({
    ok: true,
    receipt: { id: 'lead-1', reference: 'RL-2026-00099', protection_expires_at: '2027-11-23T00:00:00Z', lead_fee_tier_gbp: 0, dealer_name: null, dealer_whatsapp: null },
  }));
  const post = async () => {
    const { POST } = await import('@/app/api/stripe/checkout/route');
    const response = await POST(
      new Request('https://example.test/api/stripe/checkout', {
        method: 'POST',
        body: JSON.stringify({ kind: 'direct_buy', listing_id: input.listingId, name: 'Test Buyer', email: 'buyer@example.test' }),
      }),
    );
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };

  beforeEach(() => {
    serviceRpc.mockClear();
    submitLead.mockClear();
    routeFakes.serviceRpc = serviceRpc;
    routeFakes.submitLead = submitLead;
    routeFakes.listing = { ...listing };
  });

  it('registers the lead without reserving when Stripe is not configured', async () => {
    routeFakes.stripe = null;
    const answer = await post();
    expect(answer.status).toBe(200);
    expect(answer.body).toMatchObject({ reference: 'RL-2026-00099' });
    expect(answer.body.url).toBeUndefined();
    expect(submitLead).toHaveBeenCalledTimes(1);
    expect(serviceRpc).not.toHaveBeenCalled();
  });

  it('registers the lead without reserving when the amount is over the online limit', async () => {
    routeFakes.stripe = { checkout: { sessions: { create: vi.fn(), retrieve: vi.fn(), expire: vi.fn() } }, accounts: { retrieve: vi.fn() } };
    routeFakes.listing = { ...listing, public_price_usd: 5_000_000 };
    const answer = await post();
    expect(answer.status).toBe(200);
    expect(String(answer.body.message)).toContain('above the online payment limit');
    expect(serviceRpc).not.toHaveBeenCalled();
    expect(submitLead).toHaveBeenCalledTimes(1);
  });

  it('reserves before registering when payment can be taken online', async () => {
    const order: string[] = [];
    routeFakes.serviceRpc = vi.fn(async (fn: unknown) => {
      order.push(String(fn));
      if (fn === 'reserve_listing') return { data: hold(), error: null };
      if (fn === 'attach_hold_session') return { data: true, error: null };
      return { data: null, error: null };
    });
    routeFakes.submitLead = vi.fn(async (...args: unknown[]) => {
      order.push('submitLead');
      return submitLead(...(args as []));
    });
    const create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => {
      order.push('sessions.create');
      return session({ id: 'cs_test_route', url: 'https://checkout.stripe.test/route', metadata: params.metadata as Stripe.Metadata });
    });
    routeFakes.stripe = {
      checkout: { sessions: { create, retrieve: vi.fn(), expire: vi.fn() } },
      customers: { list: vi.fn(async () => ({ data: [{ id: 'cus_test' }] })), create: vi.fn() },
      accounts: { retrieve: vi.fn() },
    };
    const answer = await post();
    expect(answer).toEqual({ status: 200, body: { url: 'https://checkout.stripe.test/route', reference: 'RL-2026-00099' } });
    expect(order).toEqual(['reserve_listing', 'submitLead', 'sessions.create', 'attach_hold_session']);
    const params = create.mock.calls[0][0];
    expect(params.metadata).toMatchObject({ kind: 'direct_buy', hold_id: HOLD, lead_reference: 'RL-2026-00099' });
    expect(typeof params.expires_at).toBe('number');
    // VAT is off by default: no VAT line and no "VAT" anywhere in the session.
    expect(params.line_items).toHaveLength(2);
    expect(JSON.stringify(params)).not.toMatch(/VAT/);
  });
});

describe('listingPaymentIntentData (Stripe Connect)', () => {
  it('keeps the fee plus the VAT on it as the application fee when VAT is on', () => {
    const metadata: Record<string, string> = { kind: 'direct_buy' };
    const data = listingPaymentIntentData({ metadata, description: 'direct buy', connectedAccount: 'acct_test_1', feeMinor: 350000, vatMinor: 70000 });
    expect(data.application_fee_amount).toBe(420000);
    expect(data.transfer_data).toEqual({ destination: 'acct_test_1' });
    expect(metadata.connected_account).toBe('acct_test_1');
  });

  it('keeps only the fee when VAT is off', () => {
    const data = listingPaymentIntentData({ metadata: {}, description: 'direct buy', connectedAccount: 'acct_test_1', feeMinor: 350000, vatMinor: 0 });
    expect(data.application_fee_amount).toBe(350000);
  });

  it('sets no split without a connected account', () => {
    const data = listingPaymentIntentData({ metadata: {}, description: 'hold deposit', connectedAccount: null, feeMinor: 0, vatMinor: 0 });
    expect(data.application_fee_amount).toBeUndefined();
    expect(data.transfer_data).toBeUndefined();
  });
});

describe.skipIf(!actorMerged)('POST /api/stripe/checkout listing and settlement rules', () => {
  const LOT = input.listingId;
  const WINNER = '00000000-0000-4000-8000-0000000000bb';
  const submitLead = vi.fn(async () => ({
    ok: true,
    receipt: { id: 'lead-2', reference: 'RL-2026-00100', protection_expires_at: '2027-11-23T00:00:00Z', lead_fee_tier_gbp: 0, dealer_name: null, dealer_whatsapp: null },
  }));
  const result = (overrides: Record<string, unknown> = {}) => ({
    id: '00000000-0000-4000-8000-0000000000cc',
    listing_title: 'Test lot',
    listing_slug: 'test-lot',
    outcome: 'sold',
    status: 'awaiting_payment',
    winner_id: WINNER,
    winner_paddle: 'P-101',
    invoice_number: 'RLI-2026-00001',
    hammer_price_usd: 10000,
    premium_rate: 0.12,
    premium_usd: 1200,
    vat_rate: 0.2,
    vat_usd: 240,
    ...overrides,
  });
  const sessionClientFor = (userId: string | null, row: Record<string, unknown> | null) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: row, error: null }) };
    return {
      auth: { getUser: async () => ({ data: { user: userId ? { id: userId, email: 'winner@example.test' } : null } }) },
      from: vi.fn(() => query),
      rpc: vi.fn(async () => ({ data: { ended: true }, error: null })),
    };
  };
  const post = async (body: Record<string, unknown>) => {
    const { POST } = await import('@/app/api/stripe/checkout/route');
    const response = await POST(new Request('https://example.test/api/stripe/checkout', { method: 'POST', body: JSON.stringify({ name: 'Test Buyer', email: 'buyer@example.test', ...body }) }));
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  let order: string[];
  let create: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    order = [];
    submitLead.mockClear();
    routeFakes.submitLead = submitLead;
    routeFakes.fxLive = true;
    routeFakes.listing = {
      id: LOT, dealer_id: null, title: 'Test watch', slug: 'test-watch', vertical: 'horology', public_price_usd: 100000,
      price_on_request: false, sale_mode: 'direct_buy', deposit_amount_usd: 0, country: 'Switzerland', city: 'Geneva',
      is_showcase: false, moderation_status: 'approved',
    };
    routeFakes.serviceRpc = vi.fn(async (fn: unknown, args?: unknown) => {
      order.push(String(fn));
      void args;
      if (fn === 'reserve_listing') return { data: hold(), error: null };
      if (fn === 'attach_hold_session') return { data: true, error: null };
      return { data: null, error: null };
    });
    create = vi.fn(async (params: Stripe.Checkout.SessionCreateParams) => session({ id: 'cs_test_lot', url: 'https://checkout.stripe.test/lot', metadata: params.metadata as Stripe.Metadata }));
    routeFakes.stripe = {
      checkout: { sessions: { create, retrieve: vi.fn(), expire: vi.fn() } },
      customers: { list: vi.fn(async () => ({ data: [{ id: 'cus_test' }] })), create: vi.fn() },
      accounts: { retrieve: vi.fn() },
    };
  });

  it('hands the checkout to the concierge, without a hold, when live exchange rates are unavailable', async () => {
    routeFakes.fxLive = false;
    const answer = await post({ kind: 'direct_buy', listing_id: LOT });
    expect(answer.status).toBe(200);
    expect(String(answer.body.message)).toContain("could not confirm today's exchange rate");
    expect(order).not.toContain('reserve_listing');
    expect(create).not.toHaveBeenCalled();
  });

  it('records the exchange rate used in the session metadata', async () => {
    const answer = await post({ kind: 'direct_buy', listing_id: LOT });
    expect(answer.status).toBe(200);
    expect(create.mock.calls[0][0].metadata).toMatchObject({ fx_usd_rate: '0.79', fx_as_of: '2026-11-23' });
  });

  it('closes the lot first, then charges exactly the frozen hammer, premium and VAT to the winner', async () => {
    routeFakes.sessionClient = sessionClientFor(WINNER, result());
    const answer = await post({ kind: 'auction_settlement', listing_id: LOT });
    expect(answer).toEqual({ status: 200, body: { url: 'https://checkout.stripe.test/lot', reference: 'RL-2026-00100' } });
    const serviceRpc = routeFakes.serviceRpc as ReturnType<typeof vi.fn>;
    expect(serviceRpc.mock.calls[0]).toEqual(['close_auction', { p_listing_id: LOT, ...closeAuctionArgs() }]);
    expect(order.indexOf('close_auction')).toBeLessThan(order.indexOf('reserve_listing'));
    const params = create.mock.calls[0][0] as Stripe.Checkout.SessionCreateParams;
    const amounts = (params.line_items ?? []).map((item) => item.price_data?.unit_amount);
    // GBP at 0.79: hammer 10,000, premium 1,200, VAT 240 (USD).
    expect(amounts).toEqual([790000, 94800, 18960]);
    expect(params.metadata).toMatchObject({ kind: 'auction_settlement', listing_id: LOT });
  });

  it('refuses anyone but the winner with 403 and takes no hold', async () => {
    routeFakes.sessionClient = sessionClientFor('00000000-0000-4000-8000-0000000000dd', result());
    const answer = await post({ kind: 'auction_settlement', listing_id: LOT });
    expect(answer).toEqual({ status: 403, body: { error: 'Only the winning bidder can settle this lot.' } });
    expect(order).not.toContain('reserve_listing');
  });

  it('refuses with 403 when row-level security hides the result from the caller', async () => {
    routeFakes.sessionClient = sessionClientFor('00000000-0000-4000-8000-0000000000dd', null);
    const answer = await post({ kind: 'auction_settlement', listing_id: LOT });
    expect(answer.status).toBe(403);
    expect(order).not.toContain('reserve_listing');
  });

  it('refuses a cancelled or already paid result', async () => {
    routeFakes.sessionClient = sessionClientFor(WINNER, result({ status: 'cancelled' }));
    expect((await post({ kind: 'auction_settlement', listing_id: LOT })).status).toBe(422);
    routeFakes.sessionClient = sessionClientFor(WINNER, result({ status: 'paid' }));
    expect((await post({ kind: 'auction_settlement', listing_id: LOT })).status).toBe(410);
    expect(order).not.toContain('reserve_listing');
  });

  it('asks a visitor who is not signed in to sign in', async () => {
    routeFakes.sessionClient = sessionClientFor(null, null);
    expect((await post({ kind: 'auction_settlement', listing_id: LOT })).status).toBe(401);
  });
});
