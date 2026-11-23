/**
 * The /api/health report. Kept free of request and client code so it can be tested on
 * its own: the route probes the database, reads the configuration and passes both in.
 */

/** Must equal public.app_schema_version() once the Phase 1 migration is applied. */
export const EXPECTED_SCHEMA_VERSION = '20261123000000';

/** How long the database may take to answer health_check() before it counts as down. */
export const HEALTH_TIMEOUT_MS = 3000;

/** The scheduled jobs run at least daily; older than this and the report is 'degraded'. */
export const CRON_STALE_HOURS = 26;

export type HealthStatus = 'ok' | 'degraded' | 'down';
export type DatabaseErrorKind = 'not_configured' | 'timeout' | 'query_failed';

/** What public.health_check() returns. */
export interface HealthCheckRow {
  ok: boolean;
  schema_version: string | null;
  lockdown: boolean | null;
  db_time: string | null;
  last_cron_success_at: string | null;
}

export type DatabaseProbe =
  | { ok: true; latencyMs: number; row: HealthCheckRow }
  | { ok: false; latencyMs: number | null; error: DatabaseErrorKind };

export interface HealthConfigFlags {
  stripe: boolean;
  email: boolean;
  service_key: boolean;
  cron_secret: boolean;
  indexing_allowed: boolean;
  vat_enabled: boolean;
  company_details: boolean;
}

export interface PublicHealthBody {
  status: HealthStatus;
  time: string;
  checks: { database: { ok: boolean }; schema: { ok: boolean } };
}

export interface FullHealthBody {
  status: HealthStatus;
  time: string;
  checks: {
    database: { ok: boolean; latency_ms: number | null; error?: DatabaseErrorKind };
    schema: { ok: boolean; expected: string; actual: string | null; lockdown: boolean | null };
    /** ok is null when the database did not answer, so the cron state is unknown. */
    cron: { last_success_at: string | null; ok: boolean | null };
  };
  config: HealthConfigFlags;
}

export type HealthBody = PublicHealthBody | FullHealthBody;

export interface HealthInput {
  now: Date;
  database: DatabaseProbe;
  config: HealthConfigFlags;
  /** True only for a caller holding the CRON_SECRET bearer token. */
  full: boolean;
}

/**
 * 503 ('down') when the database does not answer or its schema version is not the
 * expected one; 200 'degraded' when the lockdown migration is not applied yet or the
 * last successful scheduled run is missing or older than CRON_STALE_HOURS; else 200
 * 'ok'. The public body says only whether the site works; details need the secret.
 */
export function buildHealthReport(input: HealthInput): { httpStatus: 200 | 503; body: HealthBody } {
  const { now, database, config, full } = input;
  const row = database.ok ? database.row : null;
  const schemaOk = Boolean(row && row.schema_version === EXPECTED_SCHEMA_VERSION);

  let cronOk: boolean | null = null;
  if (row) {
    const last = row.last_cron_success_at ? Date.parse(row.last_cron_success_at) : Number.NaN;
    cronOk = Number.isFinite(last) && now.getTime() - last <= CRON_STALE_HOURS * 3_600_000;
  }

  let status: HealthStatus = 'ok';
  if (!database.ok || !schemaOk) status = 'down';
  else if (row?.lockdown !== true || cronOk !== true) status = 'degraded';

  const time = now.toISOString();
  const httpStatus = status === 'down' ? 503 : 200;

  if (!full) {
    return { httpStatus, body: { status, time, checks: { database: { ok: database.ok }, schema: { ok: schemaOk } } } };
  }

  return {
    httpStatus,
    body: {
      status,
      time,
      checks: {
        database: {
          ok: database.ok,
          latency_ms: database.latencyMs,
          ...(database.ok ? {} : { error: database.error }),
        },
        schema: { ok: schemaOk, expected: EXPECTED_SCHEMA_VERSION, actual: row?.schema_version ?? null, lockdown: row?.lockdown ?? null },
        cron: { last_success_at: row?.last_cron_success_at ?? null, ok: cronOk },
      },
      config,
    },
  };
}

/** One line for the outage alert, for example "database: timeout". */
export function healthOutageDetail(database: DatabaseProbe): string {
  if (!database.ok) return `database: ${database.error}`;
  if (database.row.schema_version !== EXPECTED_SCHEMA_VERSION) {
    return `schema version ${database.row.schema_version ?? 'missing'}, expected ${EXPECTED_SCHEMA_VERSION}`;
  }
  return 'unknown';
}

type HealthQueryResult = { data: unknown; error: { message?: string } | null };

/**
 * Runs the health_check() query with a time limit. `query` receives an AbortSignal it
 * should pass on (supabase-js `.abortSignal()`); the limit also holds if it does not.
 */
export async function probeDatabase(
  query: (signal: AbortSignal) => PromiseLike<HealthQueryResult>,
  timeoutMs: number = HEALTH_TIMEOUT_MS,
): Promise<DatabaseProbe> {
  const started = Date.now();
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve('timeout');
    }, timeoutMs);
  });
  try {
    const result = await Promise.race([Promise.resolve(query(controller.signal)), timeout]);
    const latencyMs = Date.now() - started;
    if (result === 'timeout' || controller.signal.aborted) return { ok: false, latencyMs, error: 'timeout' };
    if (result.error || !result.data || typeof result.data !== 'object') {
      if (result.error) console.error(`[health] health_check failed: ${result.error.message ?? 'unknown error'}`);
      return { ok: false, latencyMs, error: 'query_failed' };
    }
    return { ok: true, latencyMs, row: result.data as HealthCheckRow };
  } catch (error) {
    const latencyMs = Date.now() - started;
    if (controller.signal.aborted) return { ok: false, latencyMs, error: 'timeout' };
    console.error(`[health] health_check failed: ${error instanceof Error ? error.message : 'unknown error'}`);
    return { ok: false, latencyMs, error: 'query_failed' };
  } finally {
    clearTimeout(timer);
  }
}

/** Which integrations are configured, as booleans only (never the values). */
export function readHealthConfig(
  env: Record<string, string | undefined>,
  derived: { indexingAllowed: boolean; vatEnabled: boolean },
): HealthConfigFlags {
  const set = (name: string) => {
    const value = env[name];
    return typeof value === 'string' && value.trim() !== '';
  };
  return {
    stripe: set('STRIPE_SECRET_KEY'),
    email: set('RESEND_API_KEY'),
    service_key: set('SUPABASE_SERVICE_ROLE_KEY'),
    cron_secret: set('CRON_SECRET'),
    indexing_allowed: derived.indexingAllowed,
    vat_enabled: derived.vatEnabled,
    company_details: set('COMPANY_LEGAL_NAME') && set('COMPANY_NUMBER') && set('COMPANY_REGISTERED_OFFICE'),
  };
}
