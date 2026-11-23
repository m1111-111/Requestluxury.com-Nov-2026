import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CloseAuctionsDeps } from '@/lib/auction-close';
import type { PendingNotice } from '@/types';

// Module fakes for the GET /api/bids lazy-close test (no network, no real database).
const sessionRpc = vi.fn();
const serviceRpc = vi.fn();
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({ rpc: sessionRpc, auth: { getUser: async () => ({ data: { user: null } }) } }),
}));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => ({ rpc: serviceRpc }) }));
vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => null }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => true, clientIp: () => '203.0.113.9' }));

const { closeAuctionArgs, runCloseAuctions } = await import('@/lib/auction-close');
const { isCronAuthorised } = await import('@/lib/cron');

describe('isCronAuthorised', () => {
  const secret = 'a-test-secret-that-is-long-enough-123456';
  it('rejects when no secret is configured', () => {
    expect(isCronAuthorised(`Bearer ${secret}`, undefined)).toBe(false);
    expect(isCronAuthorised('Bearer ', '')).toBe(false);
  });
  it('rejects a missing header', () => {
    expect(isCronAuthorised(null, secret)).toBe(false);
  });
  it('rejects a wrong token or scheme', () => {
    expect(isCronAuthorised('Bearer wrong', secret)).toBe(false);
    expect(isCronAuthorised(secret, secret)).toBe(false);
    expect(isCronAuthorised(`Bearer ${secret} `, secret)).toBe(false);
    expect(isCronAuthorised(`bearer ${secret}`, secret)).toBe(false);
  });
  it('accepts the exact Bearer token', () => {
    expect(isCronAuthorised(`Bearer ${secret}`, secret)).toBe(true);
  });
});

function lot(overrides: Partial<PendingNotice>): PendingNotice {
  return {
    result_id: '00000000-0000-4000-8000-000000000001',
    listing_id: '00000000-0000-4000-8000-0000000000aa',
    slug: 'test-lot',
    title: 'Test lot',
    is_showcase: false,
    outcome: 'sold',
    status: 'awaiting_payment',
    already_closed: false,
    winner_id: '00000000-0000-4000-8000-0000000000bb',
    winner_email: 'winner@example.test',
    winner_name: 'Test Winner',
    winner_paddle: 'P-1001',
    hammer_price_usd: 100000,
    premium_rate: 0.06,
    premium_usd: 6000,
    vat_rate: 0,
    vat_usd: 0,
    total_usd: 106000,
    invoice_number: 'RLI-2026-00001',
    payment_due_at: '2026-11-30T12:00:00Z',
    closed_at: '2026-11-23T12:00:00Z',
    winner_notice_due: true,
    admin_notice_due: true,
    ...overrides,
  };
}

interface FakeOptions {
  runId?: number | null;
  notices?: PendingNotice[];
  claim?: (target: string, id: string) => boolean;
  failOn?: string;
}

function fakeDb(options: FakeOptions = {}) {
  const calls: Array<{ fn: string; args: Record<string, unknown> | undefined }> = [];
  const db = {
    rpc: vi.fn(async (fn: string, args?: Record<string, unknown>) => {
      calls.push({ fn, args });
      if (options.failOn === fn) return { data: null, error: { message: 'boom' } };
      switch (fn) {
        case 'cron_try_begin':
          return { data: options.runId === undefined ? 42 : options.runId, error: null };
        case 'close_due_auctions':
          return { data: (options.notices ?? []).filter((n) => !n.already_closed), error: null };
        case 'pending_auction_notifications':
          return { data: options.notices ?? [], error: null };
        case 'claim_notification':
          return { data: options.claim ? options.claim(String(args?.p_target), String(args?.p_id)) : true, error: null };
        case 'release_expired_holds':
          return { data: 2, error: null };
        case 'prune_operational_data':
          return { data: { rate_limits: 1 }, error: null };
        default:
          return { data: null, error: null };
      }
    }),
  };
  const named = (fn: string) => calls.filter((call) => call.fn === fn);
  return { db: db as unknown as CloseAuctionsDeps['db'], calls, named };
}

const okSend = () => vi.fn(async () => ({ ok: true, delivered: true }));

describe('runCloseAuctions', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('does nothing and sends nothing when another run holds the lock', async () => {
    const { db, calls } = fakeDb({ runId: null, notices: [lot({})] });
    const send = okSend();
    expect(await runCloseAuctions({ db, send })).toEqual({ skipped: 'busy' });
    expect(send).not.toHaveBeenCalled();
    expect(calls.map((call) => call.fn)).toEqual(['cron_try_begin']);
  });

  it('closes with closeAuctionArgs(), sends one winner email per claimed sold lot and one admin summary', async () => {
    const notices = [
      lot({ result_id: '00000000-0000-4000-8000-000000000001' }),
      lot({ result_id: '00000000-0000-4000-8000-000000000002', outcome: 'void', status: 'cancelled', winner_email: null, winner_notice_due: false }),
      lot({ result_id: '00000000-0000-4000-8000-000000000003', outcome: 'no_bids', status: 'no_bids', winner_email: null, winner_id: null }),
      lot({ result_id: '00000000-0000-4000-8000-000000000004', title: 'Second lot' }),
    ];
    const { db, named } = fakeDb({ notices });
    const send = okSend();
    const result = await runCloseAuctions({ db, send });

    expect(named('close_due_auctions')[0].args).toEqual(closeAuctionArgs());
    const messages = send.mock.calls.map((call) => (call as unknown as [{ template?: string; to: string }])[0]);
    const winnerEmails = messages.filter((m) => m.template === 'auction_won');
    expect(winnerEmails).toHaveLength(2);
    expect(winnerEmails.every((m) => m.to === 'winner@example.test')).toBe(true);
    expect(messages.filter((m) => m.template === 'auction_admin_summary')).toHaveLength(1);
    expect(messages).toHaveLength(3);
    expect(result).toEqual({ closed: 4, notified: 3, released: 2, pruned: { rate_limits: 1 } });
    // The no-bids lot is claimed (so it is not listed again) but nobody is emailed about it.
    expect(named('claim_notification').filter((c) => c.args?.p_target === 'auction_winner')).toHaveLength(3);
    expect(named('cron_finish')).toHaveLength(1);
    expect(named('cron_finish')[0].args).toMatchObject({ p_run_id: 42, p_ok: true });
  });

  it('sends a reserve-not-met email to the highest bidder', async () => {
    const { db } = fakeDb({ notices: [lot({ outcome: 'reserve_not_met', status: 'reserve_not_met', invoice_number: null, admin_notice_due: false })] });
    const send = okSend();
    await runCloseAuctions({ db, send });
    expect(send).toHaveBeenCalledTimes(1);
    expect((send.mock.calls[0] as unknown as [{ template: string }])[0].template).toBe('auction_reserve_not_met');
  });

  it('does not send when the claim is refused', async () => {
    const { db } = fakeDb({ notices: [lot({})], claim: () => false });
    const send = okSend();
    const result = await runCloseAuctions({ db, send });
    expect(send).not.toHaveBeenCalled();
    expect(result).toMatchObject({ notified: 0 });
  });

  it('releases the claim when the winner email fails, and records the run as not ok', async () => {
    const { db, named } = fakeDb({ notices: [lot({ admin_notice_due: false })] });
    const send = vi.fn(async () => ({ ok: false, delivered: false, error: 'provider down' }));
    await runCloseAuctions({ db, send });
    expect(named('release_notification')).toEqual([{ fn: 'release_notification', args: { p_target: 'auction_winner', p_id: lot({}).result_id } }]);
    expect(named('cron_finish')[0].args).toMatchObject({ p_ok: false });
  });

  it('releases every admin claim when the summary fails', async () => {
    const notices = [lot({ winner_notice_due: false }), lot({ result_id: '00000000-0000-4000-8000-000000000009', winner_notice_due: false })];
    const { db, named } = fakeDb({ notices });
    const send = vi.fn(async () => ({ ok: false, delivered: false, error: 'provider down' }));
    await runCloseAuctions({ db, send });
    expect(send).toHaveBeenCalledTimes(1);
    expect(named('release_notification').map((c) => c.args)).toEqual([
      { p_target: 'auction_admin', p_id: notices[0].result_id },
      { p_target: 'auction_admin', p_id: notices[1].result_id },
    ]);
  });

  it('sends the admin summary only for the lots it claimed', async () => {
    const notices = [lot({ winner_notice_due: false, title: 'Claimed lot' }), lot({ result_id: '00000000-0000-4000-8000-000000000007', winner_notice_due: false, title: 'Other lot' })];
    const { db } = fakeDb({ notices, claim: (_target, id) => id === notices[0].result_id });
    const send = okSend();
    await runCloseAuctions({ db, send });
    const summary = (send.mock.calls[0] as unknown as [{ text: string }])[0];
    expect(summary.text).toContain('Claimed lot');
    expect(summary.text).not.toContain('Other lot');
  });

  it('always records the run, even when a database step fails', async () => {
    const { db, named } = fakeDb({ notices: [lot({})], failOn: 'close_due_auctions' });
    const send = okSend();
    await expect(runCloseAuctions({ db, send })).rejects.toThrow(/close_due_auctions/);
    expect(send).not.toHaveBeenCalled();
    expect(named('cron_finish')).toHaveLength(1);
    expect(named('cron_finish')[0].args).toMatchObject({ p_run_id: 42, p_ok: false });
  });
});

describe('GET /api/bids lazy close', () => {
  const listingId = '00000000-0000-4000-8000-0000000000aa';
  const baseState = { listing_id: listingId, ended: true, closed: false, recent_bids: [] };

  beforeEach(() => {
    sessionRpc.mockReset();
    serviceRpc.mockReset();
    serviceRpc.mockResolvedValue({ data: { result_id: 'x' }, error: null });
  });

  it('closes an ended lot with closeAuctionArgs() and returns the re-read state', async () => {
    sessionRpc.mockResolvedValueOnce({ data: baseState, error: null }).mockResolvedValueOnce({ data: { ...baseState, closed: true }, error: null });
    const { GET } = await import('@/app/api/bids/route');
    const response = await GET(new Request(`https://example.test/api/bids?listing_id=${listingId}`));
    const body = (await response.json()) as { state: { closed: boolean } };
    expect(serviceRpc).toHaveBeenCalledTimes(1);
    expect(serviceRpc).toHaveBeenCalledWith('close_auction', { p_listing_id: listingId, ...closeAuctionArgs() });
    expect(body.state.closed).toBe(true);
  });

  it('does not close a lot that is still running or already closed', async () => {
    const { GET } = await import('@/app/api/bids/route');
    sessionRpc.mockResolvedValueOnce({ data: { ...baseState, ended: false }, error: null });
    await GET(new Request(`https://example.test/api/bids?listing_id=${listingId}`));
    sessionRpc.mockResolvedValueOnce({ data: { ...baseState, closed: true }, error: null });
    await GET(new Request(`https://example.test/api/bids?listing_id=${listingId}`));
    expect(serviceRpc).not.toHaveBeenCalled();
  });
});
