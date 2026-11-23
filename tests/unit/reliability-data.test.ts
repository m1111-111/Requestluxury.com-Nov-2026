import { beforeEach, describe, expect, it, vi } from 'vitest';

/** What the next awaited query returns. */
const queryResult: { data: unknown; error: { message: string } | null; count?: number | null } = { data: null, error: null };

/**
 * A stand-in for a supabase-js query builder: every method returns the builder,
 * and awaiting it gives `queryResult`.
 */
function fakeBuilder(): unknown {
  const builder: Record<string | symbol, unknown> = new Proxy(
    {},
    {
      get(_target, prop) {
        if (prop === 'then') {
          return (resolve: (value: unknown) => unknown, reject: (reason: unknown) => unknown) =>
            Promise.resolve({ ...queryResult }).then(resolve, reject);
        }
        return () => builder;
      },
    },
  );
  return builder;
}

const fakeClient = { from: vi.fn(() => fakeBuilder()), rpc: vi.fn(() => fakeBuilder()) };

vi.mock('@/lib/supabase/public', () => ({ getPublicClient: () => fakeClient }));

const serviceFrom = vi.fn(() => fakeBuilder());
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: vi.fn(() => ({ from: serviceFrom })) }));

const resendSend = vi.fn(async (...args: unknown[]) => ({ data: { id: `test-message-${args.length}` }, error: null }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: resendSend };
  },
}));

// React's cache() is a server-only API; outside a request it must simply call through.
vi.mock('react', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react')>();
  return { ...actual, cache: <T>(fn: T) => fn };
});

const data = await import('@/lib/data');

beforeEach(() => {
  queryResult.data = null;
  queryResult.error = null;
  queryResult.count = null;
  serviceFrom.mockClear();
  resendSend.mockClear();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('critical catalogue readers', () => {
  it('getListings rejects with DataUnavailableError on a query error', async () => {
    queryResult.error = { message: 'connection refused' };
    const failure = await data.getListings().catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(data.DataUnavailableError);
    expect((failure as InstanceType<typeof data.DataUnavailableError>).digest).toBe('RL_DATA_UNAVAILABLE');
    expect(data.isDataUnavailable(failure)).toBe(true);
  });

  it('getListingBySlug rejects with DataUnavailableError on a query error', async () => {
    queryResult.error = { message: 'project paused' };
    const failure = await data.getListingBySlug('some-slug').catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(data.DataUnavailableError);
    expect((failure as { digest: string }).digest).toBe(data.DATA_UNAVAILABLE_DIGEST);
  });

  it('getListingBySlug returns null for a real "no row"', async () => {
    queryResult.data = null;
    await expect(data.getListingBySlug('no-such-listing')).resolves.toBeNull();
  });

  it('the other critical readers also throw', async () => {
    queryResult.error = { message: 'timeout' };
    for (const read of [
      () => data.getFeaturedListings(),
      () => data.getLiveAuctions(),
      () => data.getClosedAuctions(),
      () => data.getListingsByIds(['00000000-0000-4000-8000-000000000001']),
      () => data.getSitemapListings(),
      () => data.getVerticalCounts(),
    ]) {
      await expect(read()).rejects.toBeInstanceOf(data.DataUnavailableError);
    }
  });

  it('getListings still returns the page when the query succeeds', async () => {
    queryResult.data = [{ id: 'a' }];
    queryResult.count = 1;
    await expect(data.getListings()).resolves.toMatchObject({ items: [{ id: 'a' }], total: 1, page: 1 });
  });
});

describe('optional readers', () => {
  it('getSponsorFor returns null on error', async () => {
    queryResult.error = { message: 'connection refused' };
    await expect(data.getSponsorFor('home')).resolves.toBeNull();
  });

  it('getRelatedListings returns an empty list on error', async () => {
    queryResult.error = { message: 'connection refused' };
    await expect(data.getRelatedListings({ id: 'x', vertical: 'yachts' } as never)).resolves.toEqual([]);
  });
});

describe('DataUnavailableError', () => {
  it('sends no email when created', async () => {
    const error = new data.DataUnavailableError('test', new Error('cause'));
    expect(error.scope).toBe('test');
    expect(error.message).toContain('test');
    await Promise.resolve();
    expect(resendSend).not.toHaveBeenCalled();
    expect(serviceFrom).not.toHaveBeenCalled();
  });

  it('notifyOutage sends one email for two calls within 60 minutes and never writes email_log', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.stubEnv('ALERT_EMAIL', 'ops@example.test');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-23T10:00:00Z'));
    try {
      const { notifyOutage } = await import('@/lib/alerts');
      await notifyOutage('health', 'database: timeout');
      vi.setSystemTime(new Date('2026-11-23T10:45:00Z'));
      await notifyOutage('health', 'database: timeout');
      expect(resendSend).toHaveBeenCalledTimes(1);
      expect(resendSend).toHaveBeenCalledWith(expect.objectContaining({ to: 'ops@example.test' }));
      expect(serviceFrom).not.toHaveBeenCalled();

      vi.setSystemTime(new Date('2026-11-23T11:01:00Z'));
      await notifyOutage('health', 'database: timeout');
      expect(resendSend).toHaveBeenCalledTimes(2);
      expect(serviceFrom).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('notifyOutage never throws, even when sending fails', async () => {
    vi.stubEnv('RESEND_API_KEY', 're_test_key');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-11-24T10:00:00Z'));
    resendSend.mockRejectedValueOnce(new Error('network down'));
    try {
      const { notifyOutage } = await import('@/lib/alerts');
      await expect(notifyOutage('health', 'database: query_failed')).resolves.toBeUndefined();
      // The failed attempt sent nothing, so the next check may try again at once.
      await notifyOutage('health', 'database: query_failed');
      expect(resendSend).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    }
  });

  it('is recognised by its digest after crossing a serialisation boundary', () => {
    expect(data.isDataUnavailable({ digest: 'RL_DATA_UNAVAILABLE' })).toBe(true);
    expect(data.isDataUnavailable(new Error('other'))).toBe(false);
    expect(data.isDataUnavailable(null)).toBe(false);
  });
});
