import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  CRON_STALE_HOURS,
  EXPECTED_SCHEMA_VERSION,
  buildHealthReport,
  healthOutageDetail,
  probeDatabase,
  readHealthConfig,
  type DatabaseProbe,
  type HealthCheckRow,
  type HealthConfigFlags,
} from '@/lib/health';

const NOW = new Date('2026-11-23T12:00:00Z');

const CONFIG: HealthConfigFlags = {
  stripe: true,
  email: true,
  service_key: true,
  cron_secret: true,
  indexing_allowed: false,
  vat_enabled: false,
  company_details: false,
};

function row(overrides: Partial<HealthCheckRow> = {}): HealthCheckRow {
  return {
    ok: true,
    schema_version: EXPECTED_SCHEMA_VERSION,
    lockdown: true,
    db_time: NOW.toISOString(),
    last_cron_success_at: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
    ...overrides,
  };
}

const healthy = (overrides: Partial<HealthCheckRow> = {}): DatabaseProbe => ({ ok: true, latencyMs: 42, row: row(overrides) });

function report(database: DatabaseProbe, full = true) {
  return buildHealthReport({ now: NOW, database, config: CONFIG, full });
}

/** Every key path of an object, for example 'checks.database.ok'. */
function keyPaths(value: unknown, prefix = ''): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return [prefix];
  return Object.entries(value as Record<string, unknown>).flatMap(([key, inner]) => keyPaths(inner, prefix ? `${prefix}.${key}` : key));
}

describe('buildHealthReport', () => {
  it('gives 200 ok when all is well', () => {
    const { httpStatus, body } = report(healthy());
    expect(httpStatus).toBe(200);
    expect(body.status).toBe('ok');
    expect(body.time).toBe(NOW.toISOString());
  });

  it('gives 503 down on a database error, a timeout or a missing configuration', () => {
    for (const error of ['query_failed', 'timeout', 'not_configured'] as const) {
      const { httpStatus, body } = report({ ok: false, latencyMs: error === 'not_configured' ? null : 3000, error });
      expect(httpStatus).toBe(503);
      expect(body.status).toBe('down');
      expect(body.checks.database.ok).toBe(false);
      expect(body.checks.schema.ok).toBe(false);
      expect((body as { checks: { database: { error?: string } } }).checks.database.error).toBe(error);
    }
  });

  it('gives 503 down when the schema version does not match', () => {
    for (const version of ['20250101000000', null]) {
      const { httpStatus, body } = report(healthy({ schema_version: version }));
      expect(httpStatus).toBe(503);
      expect(body.status).toBe('down');
      expect(body.checks.database.ok).toBe(true);
      expect(body.checks.schema.ok).toBe(false);
    }
  });

  it('gives 200 degraded when the last successful cron run is older than 26 hours or missing', () => {
    const stale = new Date(NOW.getTime() - (CRON_STALE_HOURS * 60 + 1) * 60 * 1000).toISOString();
    for (const last of [stale, null]) {
      const { httpStatus, body } = report(healthy({ last_cron_success_at: last }));
      expect(httpStatus).toBe(200);
      expect(body.status).toBe('degraded');
      expect((body as { checks: { cron: { ok: boolean | null } } }).checks.cron.ok).toBe(false);
    }
    const fresh = new Date(NOW.getTime() - (CRON_STALE_HOURS * 60 - 1) * 60 * 1000).toISOString();
    expect(report(healthy({ last_cron_success_at: fresh })).body.status).toBe('ok');
  });

  it('gives 200 degraded while the lockdown migration is not applied', () => {
    const { httpStatus, body } = report(healthy({ lockdown: false }));
    expect(httpStatus).toBe(200);
    expect(body.status).toBe('degraded');
  });

  it('the public body has exactly status, time, checks.database.ok and checks.schema.ok', () => {
    for (const database of [healthy(), healthy({ lockdown: false }), { ok: false, latencyMs: 3000, error: 'timeout' } as DatabaseProbe]) {
      const { body } = report(database, false);
      expect(keyPaths(body).sort()).toEqual(['checks.database.ok', 'checks.schema.ok', 'status', 'time']);
    }
  });

  it('the full body adds latency, schema versions, lockdown, cron and configuration flags', () => {
    const { body } = report(healthy());
    expect(body).toMatchObject({
      checks: {
        database: { ok: true, latency_ms: 42 },
        schema: { ok: true, expected: EXPECTED_SCHEMA_VERSION, actual: EXPECTED_SCHEMA_VERSION, lockdown: true },
        cron: { ok: true },
      },
      config: CONFIG,
    });
    expect(body.checks.database).not.toHaveProperty('error');
  });

  it('reports cron as unknown (null) when the database is down', () => {
    const { body } = report({ ok: false, latencyMs: null, error: 'not_configured' });
    expect((body as { checks: { cron: { ok: boolean | null } } }).checks.cron.ok).toBeNull();
  });
});

describe('probeDatabase', () => {
  it('returns the row when the query answers', async () => {
    const probe = await probeDatabase(async () => ({ data: row(), error: null }));
    expect(probe).toMatchObject({ ok: true, row: { schema_version: EXPECTED_SCHEMA_VERSION } });
  });

  it('classifies a query error as query_failed', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(probeDatabase(async () => ({ data: null, error: { message: 'boom' } }))).resolves.toMatchObject({ ok: false, error: 'query_failed' });
    await expect(
      probeDatabase(async () => {
        throw new Error('fetch failed');
      }),
    ).resolves.toMatchObject({ ok: false, error: 'query_failed' });
  });

  it('gives up after the time limit and aborts the query', async () => {
    let seen: AbortSignal | null = null;
    const probe = await probeDatabase((signal) => {
      seen = signal;
      return new Promise(() => undefined);
    }, 20);
    expect(probe).toMatchObject({ ok: false, error: 'timeout' });
    expect(seen!.aborted).toBe(true);
  });
});

describe('readHealthConfig and healthOutageDetail', () => {
  it('reports booleans only', () => {
    const flags = readHealthConfig(
      { STRIPE_SECRET_KEY: 'sk_test_x', RESEND_API_KEY: '', CRON_SECRET: 'x'.repeat(32), COMPANY_LEGAL_NAME: 'Test Ltd', COMPANY_NUMBER: '01234567' },
      { indexingAllowed: false, vatEnabled: false },
    );
    expect(flags).toEqual({
      stripe: true,
      email: false,
      service_key: false,
      cron_secret: true,
      indexing_allowed: false,
      vat_enabled: false,
      company_details: false,
    });
    for (const value of Object.values(flags)) expect(typeof value).toBe('boolean');
  });

  it('describes what failed', () => {
    expect(healthOutageDetail({ ok: false, latencyMs: 3000, error: 'timeout' })).toBe('database: timeout');
    expect(healthOutageDetail(healthy({ schema_version: '1' }))).toContain('expected 20261123000000');
  });
});

/**
 * The route imports isCronAuthorised (lib/cron.ts) and buyerFeeVatRate (lib/money.ts),
 * which the money area adds (spec 2.7). Vitest cannot mock a module file that does not
 * exist yet, so these route tests run once both files are present (after integration).
 */
const moneyContractsPresent = ['../../lib/cron.ts', '../../lib/money.ts'].every((file) => existsSync(new URL(file, import.meta.url)));

describe.skipIf(!moneyContractsPresent)('GET /api/health', () => {
  const SECRET = 's'.repeat(40);
  const rpc = vi.fn();
  const notifyOutage = vi.fn(async () => undefined);
  const afterCallbacks: Array<() => unknown> = [];

  vi.doMock('@/lib/supabase/public', () => ({ getPublicClient: () => ({ rpc }) }));
  vi.doMock('@/lib/alerts', () => ({ notifyOutage }));
  // Contracts owned by the money area (spec 2.7); mocked here.
  vi.doMock('@/lib/cron', () => ({
    isCronAuthorised: (authorization: string | null, secret: string | undefined) => Boolean(secret) && authorization === `Bearer ${secret}`,
  }));
  vi.doMock('@/lib/money', () => ({ buyerFeeVatRate: () => 0 }));
  vi.doMock('next/server', async (importOriginal) => {
    const actual = await importOriginal<typeof import('next/server')>();
    return { ...actual, after: (callback: () => unknown) => afterCallbacks.push(callback) };
  });

  beforeEach(() => {
    vi.stubEnv('CRON_SECRET', SECRET);
    rpc.mockReset();
    notifyOutage.mockClear();
    afterCallbacks.length = 0;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  const answer = (data: unknown, error: unknown = null) => ({ abortSignal: () => Promise.resolve({ data, error }) });

  it('answers the public body without the token, no-store, 200', async () => {
    rpc.mockReturnValue(answer(row()));
    const { GET } = await import('@/app/api/health/route');
    const response = await GET(new Request('https://requestluxury.com/api/health'));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(rpc).toHaveBeenCalledWith('health_check');
    const body = await response.json();
    expect(keyPaths(body).sort()).toEqual(['checks.database.ok', 'checks.schema.ok', 'status', 'time']);
    expect(afterCallbacks).toHaveLength(0);
  });

  it('gives the full body only with the right bearer token', async () => {
    rpc.mockReturnValue(answer(row()));
    const { GET } = await import('@/app/api/health/route');
    const wrong = await GET(new Request('https://requestluxury.com/api/health', { headers: { authorization: 'Bearer wrong' } }));
    expect(await wrong.json()).not.toHaveProperty('config');
    const right = await GET(new Request('https://requestluxury.com/api/health', { headers: { authorization: `Bearer ${SECRET}` } }));
    const body = await right.json();
    expect(body).toHaveProperty('config');
    expect(body.checks.schema.expected).toBe(EXPECTED_SCHEMA_VERSION);
  });

  it('answers 503 with Retry-After and schedules one outage alert when the database fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    rpc.mockReturnValue(answer(null, { message: 'connection refused' }));
    const { GET } = await import('@/app/api/health/route');
    const response = await GET(new Request('https://requestluxury.com/api/health'));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('120');
    expect((await response.json()).status).toBe('down');
    expect(notifyOutage).not.toHaveBeenCalled();
    expect(afterCallbacks).toHaveLength(1);
    await afterCallbacks[0]();
    expect(notifyOutage).toHaveBeenCalledWith('health', 'database: query_failed');
  });
});
