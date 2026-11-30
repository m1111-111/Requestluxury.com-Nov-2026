import { beforeEach, describe, expect, it, vi } from 'vitest';

// Admin money actions: the admin check comes first, the note is trimmed, the database function does
// the work, and an open payment page is closed afterwards. No database, Stripe or email is used.
const fakes = vi.hoisted(() => ({
  context: null as unknown,
  stripe: null as unknown,
}));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => null) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auth')>()),
  getAdminContext: vi.fn(async () => fakes.context),
}));
vi.mock('@/lib/stripe', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/stripe')>()), getStripe: () => fakes.stripe }));

import { releaseListingHold, setAuctionResultStatus } from '@/app/admin/actions';

const HOLD = '00000000-0000-4000-8000-000000000301';
const RESULT = '00000000-0000-4000-8000-000000000302';
const LOT = '00000000-0000-4000-8000-000000000303';

function fakeSupabase(rpcAnswer: { data: unknown; error: { code?: string; message: string } | null }, rows: Record<string, unknown> = {}) {
  const rpc = vi.fn(async () => rpcAnswer);
  const from = vi.fn((table: string) => {
    const query = { select: () => query, eq: () => query, maybeSingle: async () => ({ data: rows[table] ?? null, error: null }) };
    return query;
  });
  return { rpc, from };
}

function fakeStripe(status: 'open' | 'complete' | 'expired') {
  return { checkout: { sessions: { retrieve: vi.fn(async () => ({ id: 'cs_test_admin', status })), expire: vi.fn(async () => ({})) } } };
}

beforeEach(() => {
  fakes.context = null;
  fakes.stripe = null;
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});

describe('releaseListingHold', () => {
  it('refuses without a fresh admin session before touching the database', async () => {
    await expect(releaseListingHold(HOLD, 'Transfer will not be sent')).rejects.toThrow('Not authorised');
  });

  it('needs a note and a valid id', async () => {
    const supabase = fakeSupabase({ data: null, error: null });
    fakes.context = { supabase };
    expect(await releaseListingHold('not-a-uuid', 'Transfer will not be sent')).toEqual({ ok: false, error: 'Invalid request.' });
    expect((await releaseListingHold(HOLD, '  x ')).ok).toBe(false);
    expect(supabase.rpc).not.toHaveBeenCalled();
  });

  it('releases through admin_release_listing_hold with the trimmed note and closes an open payment page', async () => {
    const supabase = fakeSupabase({ data: { hold_id: HOLD, status: 'released', stripe_session_id: 'cs_test_admin' }, error: null });
    const stripe = fakeStripe('open');
    fakes.context = { supabase };
    fakes.stripe = stripe;
    const answer = await releaseListingHold(HOLD, '  Buyer will not send the transfer  ');
    expect(answer.ok).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_release_listing_hold', { p_hold_id: HOLD, p_note: 'Buyer will not send the transfer' });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_test_admin');
  });

  it('leaves a completed (bank transfer) session alone', async () => {
    const supabase = fakeSupabase({ data: { hold_id: HOLD, status: 'released', stripe_session_id: 'cs_test_admin' }, error: null });
    const stripe = fakeStripe('complete');
    fakes.context = { supabase };
    fakes.stripe = stripe;
    expect((await releaseListingHold(HOLD, 'Transfer will not be sent')).ok).toBe(true);
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  });

  it('explains a reservation that has already ended', async () => {
    fakes.context = { supabase: fakeSupabase({ data: null, error: { code: '22023', message: 'This reservation has already ended' } }) };
    expect(await releaseListingHold(HOLD, 'Transfer will not be sent')).toEqual({
      ok: false,
      error: 'This reservation has already ended. Refresh the page to see the current list.',
    });
  });
});

describe('setAuctionResultStatus', () => {
  it('refuses without a fresh admin session', async () => {
    await expect(setAuctionResultStatus(RESULT, 'paid', 'Paid by bank transfer')).rejects.toThrow('Not authorised');
  });

  it('marks paid with the trimmed note and expires nothing', async () => {
    const supabase = fakeSupabase({ data: {}, error: null });
    const stripe = fakeStripe('open');
    fakes.context = { supabase };
    fakes.stripe = stripe;
    expect((await setAuctionResultStatus(RESULT, 'paid', '  Paid by bank transfer ')).ok).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_set_auction_result_status', { p_result_id: RESULT, p_status: 'paid', p_note: 'Paid by bank transfer' });
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  });

  it("on cancel, closes the winner's open payment page", async () => {
    const supabase = fakeSupabase({ data: {}, error: null }, { auction_results: { listing_id: LOT }, listing_holds: { stripe_session_id: 'cs_test_admin' } });
    const stripe = fakeStripe('open');
    fakes.context = { supabase };
    fakes.stripe = stripe;
    expect((await setAuctionResultStatus(RESULT, 'cancelled', 'Winner withdrew')).ok).toBe(true);
    expect(supabase.rpc).toHaveBeenCalledWith('admin_set_auction_result_status', { p_result_id: RESULT, p_status: 'cancelled', p_note: 'Winner withdrew' });
    expect(stripe.checkout.sessions.expire).toHaveBeenCalledWith('cs_test_admin');
  });

  it('does not expire anything when the database refuses the change', async () => {
    const supabase = fakeSupabase({ data: null, error: { code: '22023', message: 'refused' } }, { auction_results: { listing_id: LOT }, listing_holds: { stripe_session_id: 'cs_test_admin' } });
    const stripe = fakeStripe('open');
    fakes.context = { supabase };
    fakes.stripe = stripe;
    expect((await setAuctionResultStatus(RESULT, 'cancelled', 'Winner withdrew')).ok).toBe(false);
    expect(stripe.checkout.sessions.expire).not.toHaveBeenCalled();
  });
});
