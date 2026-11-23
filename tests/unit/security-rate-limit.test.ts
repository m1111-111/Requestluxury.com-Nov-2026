import { beforeEach, describe, expect, it, vi } from 'vitest';

const serviceClient = { current: null as null | { rpc: ReturnType<typeof vi.fn> } };
const writeClient = { current: null as null | { client: { rpc: ReturnType<typeof vi.fn> }; userId: string | null } };

vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => serviceClient.current }));
vi.mock('@/lib/supabase/actor', () => ({ getWriteClient: async () => writeClient.current }));
vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => null }));
vi.mock('@/lib/email', () => ({
  sendEmail: vi.fn(async () => ({ ok: true })),
  leadConfirmationEmail: vi.fn(() => ({})),
  leadNotificationEmail: vi.fn(() => ({})),
}));
vi.mock('next/server', async (importOriginal) => {
  const actual = await importOriginal<typeof import('next/server')>();
  return { ...actual, after: vi.fn() };
});

import { checkRateLimit, clientIp, rateLimitBucket } from '@/lib/rate-limit';
import { SERVICE_UNAVAILABLE, TOO_MANY_REQUESTS, submitLead, type LeadInput } from '@/lib/leads';
import { POST as postLead } from '@/app/api/leads/route';

const IP = '203.0.113.77';

beforeEach(() => {
  serviceClient.current = null;
  writeClient.current = null;
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('rateLimitBucket', () => {
  it('hashes the key so no address is stored', () => {
    const bucket = rateLimitBucket(`leads:ip:${IP}`);
    expect(bucket).toMatch(/^rl:[0-9a-f]{40}$/);
    expect(bucket).not.toContain(IP);
    expect(rateLimitBucket(`leads:ip:${IP}`)).toBe(bucket);
    expect(rateLimitBucket('leads:ip:203.0.113.78')).not.toBe(bucket);
  });
});

describe('checkRateLimit', () => {
  it('calls rate_limit_hit with a hashed bucket and returns its answer', async () => {
    const rpc = vi.fn(async () => ({ data: false, error: null }));
    serviceClient.current = { rpc };
    await expect(checkRateLimit(`leads:ip:${IP}`, 10, 60)).resolves.toBe(false);
    expect(rpc).toHaveBeenCalledTimes(1);
    const [name, args] = rpc.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(name).toBe('rate_limit_hit');
    expect(args).toEqual({ p_bucket: rateLimitBucket(`leads:ip:${IP}`), p_limit: 10, p_window_seconds: 60 });
    expect(JSON.stringify(args)).not.toContain(IP);

    rpc.mockResolvedValueOnce({ data: true, error: null });
    await expect(checkRateLimit(`leads:ip:${IP}`, 10, 60)).resolves.toBe(true);
  });

  it('falls back to the memory limiter when there is no service client', async () => {
    const key = 'test:no-service';
    expect(await checkRateLimit(key, 2, 60)).toBe(true);
    expect(await checkRateLimit(key, 2, 60)).toBe(true);
    expect(await checkRateLimit(key, 2, 60)).toBe(false);
  });

  it('falls back to the memory limiter when the RPC returns an error', async () => {
    serviceClient.current = { rpc: vi.fn(async () => ({ data: null, error: { message: 'boom' } })) };
    const key = 'test:rpc-error';
    expect(await checkRateLimit(key, 1, 60)).toBe(true);
    expect(await checkRateLimit(key, 1, 60)).toBe(false);
  });

  it('falls back to the memory limiter when the RPC throws', async () => {
    serviceClient.current = {
      rpc: vi.fn(async () => {
        throw new Error('fetch failed');
      }),
    };
    const key = 'test:rpc-throws';
    expect(await checkRateLimit(key, 1, 60)).toBe(true);
    expect(await checkRateLimit(key, 1, 60)).toBe(false);
  });
});

describe('clientIp', () => {
  const request = (headers: Record<string, string>) => new Request('https://www.example.com/api/leads', { headers });

  it('prefers x-vercel-forwarded-for over a spoofed x-forwarded-for', () => {
    expect(clientIp(request({ 'x-forwarded-for': '6.6.6.6', 'x-vercel-forwarded-for': IP }))).toBe(IP);
  });

  it('then x-real-ip, then the first x-forwarded-for entry, then unknown', () => {
    expect(clientIp(request({ 'x-forwarded-for': '6.6.6.6', 'x-real-ip': IP }))).toBe(IP);
    expect(clientIp(request({ 'x-forwarded-for': `${IP}, 10.0.0.1` }))).toBe(IP);
    expect(clientIp(request({}))).toBe('unknown');
  });
});

describe('POST /api/leads', () => {
  it('refuses stay enquiries with 400', async () => {
    const response = await postLead(
      new Request('https://www.example.com/api/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.1' },
        body: JSON.stringify({ lead_type: 'stay_enquiry', name: 'Test Guest', email: 'guest@example.com', metadata: { stay_type: 'villa' } }),
      }),
    );
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ error: 'Please use the stays enquiry form.' });
  });

  it('answers 503 with Retry-After when the database cannot be reached', async () => {
    writeClient.current = { client: { rpc: vi.fn(async () => ({ data: null, error: { message: 'TypeError: fetch failed' }, status: 0 })) }, userId: null };
    const response = await postLead(
      new Request('https://www.example.com/api/leads', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-vercel-forwarded-for': '198.51.100.2' },
        body: JSON.stringify({ lead_type: 'concierge_service', name: 'Test Buyer', email: 'buyer@example.com' }),
      }),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('120');
  });
});

describe('submitLead error mapping', () => {
  const input: LeadInput = {
    leadType: 'asset_inquiry',
    name: 'Test Buyer',
    email: 'buyer@example.com',
    phone: '',
    message: '',
    listingId: null,
    metadata: {},
  };
  const answer = (response: unknown) => ({ rpc: vi.fn(async () => response) }) as never;

  it('uses the write client when no client is passed', async () => {
    const rpc = vi.fn(async () => ({ data: { id: 'x', reference: 'RL-2026-00001' }, error: null }));
    writeClient.current = { client: { rpc }, userId: null };
    const result = await submitLead(input);
    expect(result.ok).toBe(true);
    expect(rpc).toHaveBeenCalledWith('create_lead', expect.objectContaining({ p_lead_type: 'asset_inquiry' }));
  });

  it('answers 503 when no write client is available', async () => {
    const result = await submitLead(input);
    expect(result).toMatchObject({ ok: false, status: 503 });
  });

  it('maps PT429 to 429', async () => {
    const result = await submitLead(input, answer({ data: null, error: { code: 'PT429', message: TOO_MANY_REQUESTS }, status: 429 }));
    expect(result).toEqual({ ok: false, status: 429, error: TOO_MANY_REQUESTS });
  });

  it('maps 22023 to 400 with the known buyer message', async () => {
    const result = await submitLead(input, answer({ data: null, error: { code: '22023', message: 'This listing is not available' }, status: 400 }));
    expect(result).toEqual({ ok: false, status: 400, error: 'This listing is not available.' });
  });

  it('maps another 22023 to the generic 400 message', async () => {
    const result = await submitLead(input, answer({ data: null, error: { code: '22023', message: 'internal detail' }, status: 400 }));
    expect(result).toEqual({ ok: false, status: 400, error: 'Please check the details and try again.' });
  });

  it.each([
    [{ message: 'TypeError: fetch failed' }, 0],
    [{ message: 'canceling statement due to statement timeout' }, 0],
    [{ code: 'PGRST001', message: 'Could not connect' }, 503],
    [{ code: 'PGRST003', message: 'Timed out acquiring connection' }, 504],
    [{ code: 'XX000', message: 'server error' }, 502],
  ])('maps the connection error %j to 503', async (error, status) => {
    const result = await submitLead(input, answer({ data: null, error, status }));
    expect(result).toEqual({ ok: false, status: 503, error: SERVICE_UNAVAILABLE });
  });

  it('maps a thrown network error to 503', async () => {
    const client = {
      rpc: vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    } as never;
    expect(await submitLead(input, client)).toEqual({ ok: false, status: 503, error: SERVICE_UNAVAILABLE });
  });
});
