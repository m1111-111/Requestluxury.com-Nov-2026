import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Thin handler tests for /api/cron/close-auctions and /api/stripe/availability (no network, no database).
const fakes = vi.hoisted(() => ({
  serviceClient: null as unknown,
  publicRpc: vi.fn(),
  runCloseAuctions: vi.fn(),
}));
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => fakes.serviceClient }));
vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => ({ rpc: fakes.publicRpc }) }));
vi.mock('@/lib/auction-close', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/auction-close')>()),
  runCloseAuctions: fakes.runCloseAuctions,
}));
vi.mock('@/lib/email', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/email')>()), sendEmail: vi.fn() }));

const cron = await import('@/app/api/cron/close-auctions/route');
const availability = await import('@/app/api/stripe/availability/route');

const SECRET = 'a-test-secret-that-is-long-enough-123456';
const cronRequest = (auth?: string) =>
  new Request('https://example.test/api/cron/close-auctions', { headers: auth ? { authorization: auth } : {} });

describe('/api/cron/close-auctions', () => {
  beforeEach(() => {
    fakes.serviceClient = { rpc: vi.fn() };
    fakes.runCloseAuctions.mockReset();
  });
  afterEach(() => vi.unstubAllEnvs());

  it('answers 503 when CRON_SECRET is not set, before checking anything else', async () => {
    vi.stubEnv('CRON_SECRET', '');
    const response = await cron.GET(cronRequest(`Bearer ${SECRET}`));
    expect(response.status).toBe(503);
    expect(fakes.runCloseAuctions).not.toHaveBeenCalled();
  });

  it('answers 401 to a wrong or missing token', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    expect((await cron.GET(cronRequest('Bearer wrong'))).status).toBe(401);
    expect((await cron.POST(cronRequest())).status).toBe(401);
    expect(fakes.runCloseAuctions).not.toHaveBeenCalled();
  });

  it('answers 503 without a service key', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    fakes.serviceClient = null;
    expect((await cron.GET(cronRequest(`Bearer ${SECRET}`))).status).toBe(503);
  });

  it('runs once with the right token, is never cached, and reports a busy run', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    fakes.runCloseAuctions.mockResolvedValue({ skipped: 'busy' });
    const response = await cron.GET(cronRequest(`Bearer ${SECRET}`));
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true, skipped: 'busy' });
    expect(fakes.runCloseAuctions).toHaveBeenCalledTimes(1);
  });

  it('answers 503 when the run fails', async () => {
    vi.stubEnv('CRON_SECRET', SECRET);
    fakes.runCloseAuctions.mockRejectedValue(new Error('db down'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect((await cron.GET(cronRequest(`Bearer ${SECRET}`))).status).toBe(503);
    spy.mockRestore();
  });
});

describe('/api/stripe/availability', () => {
  const id = '00000000-0000-4000-8000-0000000000aa';
  const get = (listingId: string) => availability.GET(new Request(`https://example.test/api/stripe/availability?listing_id=${listingId}`));

  beforeEach(() => fakes.publicRpc.mockReset());
  afterEach(() => vi.unstubAllEnvs());

  it('answers 400 for an invalid id without asking the database', async () => {
    expect((await get('not-a-uuid')).status).toBe(400);
    expect(fakes.publicRpc).not.toHaveBeenCalled();
  });

  it('answers 404 when the listing is unknown', async () => {
    fakes.publicRpc.mockResolvedValue({ data: null, error: null });
    expect((await get(id)).status).toBe(404);
  });

  it('answers 503 with Retry-After when the database fails', async () => {
    fakes.publicRpc.mockResolvedValue({ data: null, error: { message: 'down' } });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await get(id);
    spy.mockRestore();
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('120');
  });

  it('reports the status and a fee VAT rate of 0 by default', async () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '');
    fakes.publicRpc.mockResolvedValue({ data: { status: 'reserved', reserved_until: '2026-12-01T10:00:00Z' }, error: null });
    const response = await get(id);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'reserved', reserved_until: '2026-12-01T10:00:00Z', fee_vat_rate: 0 });
    expect(fakes.publicRpc).toHaveBeenCalledWith('listing_availability', { p_listing_id: id });
  });
});
