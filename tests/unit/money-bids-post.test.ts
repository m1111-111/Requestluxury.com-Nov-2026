import { beforeEach, describe, expect, it, vi } from 'vitest';

// Module fakes for POST /api/bids (no network, no real database). The bid rules live in the
// database trigger; this checks how the route turns its answers into what a bidder sees.
const insert = vi.fn();
const rpc = vi.fn();
let rateLimitOk = true;
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabase: async () => ({
    rpc,
    from: () => ({ insert }),
    auth: { getUser: async () => ({ data: { user: { id: '00000000-0000-4000-8000-0000000000b1' } } }) },
  }),
}));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => null }));
vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => null }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: async () => rateLimitOk, clientIp: () => '203.0.113.9' }));

const { POST } = await import('@/app/api/bids/route');

const listingId = '00000000-0000-4000-8000-0000000000aa';
const state = { listing_id: listingId, ended: false, closed: false, recent_bids: [] };

function bid(amount: unknown = 5000) {
  return POST(new Request('https://example.test/api/bids', { method: 'POST', body: JSON.stringify({ listing_id: listingId, amount }) }));
}

describe('POST /api/bids', () => {
  beforeEach(() => {
    insert.mockReset();
    rpc.mockReset();
    rpc.mockResolvedValue({ data: state, error: null });
    rateLimitOk = true;
  });

  it('answers 429 when the database bid limit (PT429) refuses the bid, with the current state', async () => {
    insert.mockResolvedValue({ error: { code: 'PT429', message: 'Too many requests. Please wait a moment and try again.' } });
    const response = await bid();
    const body = (await response.json()) as { error: string; state: unknown };
    expect(response.status).toBe(429);
    expect(body.error).toBe('Too many requests. Please wait a moment and try again.');
    expect(body.state).toEqual(state);
  });

  it('passes the showcase refusal to the bidder in the public "demonstration" wording with 422', async () => {
    insert.mockResolvedValue({ error: { code: '22023', message: 'Showcase lots are illustrative and do not accept bids' } });
    const response = await bid();
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe('Demonstration listings are illustrative and do not accept bids.');
  });

  it('passes the minimum-bid message through with 422', async () => {
    insert.mockResolvedValue({ error: { code: '22023', message: 'The minimum bid is now USD 1,250' } });
    const response = await bid(500);
    expect(response.status).toBe(422);
    expect(((await response.json()) as { error: string }).error).toBe('The minimum bid is now USD 1,250');
  });

  it('never shows an unexpected database message', async () => {
    insert.mockResolvedValue({ error: { code: 'XX000', message: 'internal: relation detail' } });
    const response = await bid();
    expect(response.status).toBe(500);
    expect(((await response.json()) as { error: string }).error).toBe('Your bid could not be placed. Please try again.');
  });

  it('refuses before the database when the per-IP limit is reached', async () => {
    rateLimitOk = false;
    const response = await bid();
    expect(response.status).toBe(429);
    expect(insert).not.toHaveBeenCalled();
  });

  it('rounds the amount to cents and inserts as the signed-in bidder', async () => {
    insert.mockResolvedValue({ error: null });
    const response = await bid(5000.556);
    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalledWith({ listing_id: listingId, bidder_id: '00000000-0000-4000-8000-0000000000b1', bid_amount_usd: 5000.56 });
  });
});
