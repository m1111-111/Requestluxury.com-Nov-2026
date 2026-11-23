import { NextResponse, after } from 'next/server';
import { notifyOutage } from '@/lib/alerts';
import { isCronAuthorised } from '@/lib/cron';
import { buildHealthReport, healthOutageDetail, probeDatabase, readHealthConfig, type DatabaseProbe } from '@/lib/health';
import { buyerFeeVatRate } from '@/lib/money';
import { isIndexingAllowed } from '@/lib/seo';
import { getPublicClient } from '@/lib/supabase/public';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Health check for the external uptime monitor (every 15 minutes). Runs
 * public.health_check() with the anonymous client and a 3-second limit. The public
 * answer says only whether the site works; the full report needs
 * `Authorization: Bearer ${CRON_SECRET}`. 200 when the database answers with the
 * expected schema version, else 503 with Retry-After, plus one outage email an hour.
 */
export async function GET(request: Request) {
  const full = isCronAuthorised(request.headers.get('authorization'), process.env.CRON_SECRET);

  const supabase = getPublicClient();
  const database: DatabaseProbe = supabase
    ? await probeDatabase((signal) => supabase.rpc('health_check').abortSignal(signal))
    : { ok: false, latencyMs: null, error: 'not_configured' };

  const { httpStatus, body } = buildHealthReport({
    now: new Date(),
    database,
    config: readHealthConfig(process.env, { indexingAllowed: isIndexingAllowed(), vatEnabled: buyerFeeVatRate() > 0 }),
    full,
  });

  const headers: Record<string, string> = { 'Cache-Control': 'no-store' };
  if (httpStatus === 503) headers['Retry-After'] = '120';

  if (body.status === 'down') {
    after(() => notifyOutage('health', healthOutageDetail(database)));
  }

  return NextResponse.json(body, { status: httpStatus, headers });
}
