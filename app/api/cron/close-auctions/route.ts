import { NextResponse } from 'next/server';
import { runCloseAuctions } from '@/lib/auction-close';
import { isCronAuthorised } from '@/lib/cron';
import { sendEmail } from '@/lib/email';
import { getServiceClient } from '@/lib/supabase/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/**
 * Closes ended auctions, sends the result emails, releases expired checkout holds and prunes old
 * operational rows. Called daily by Vercel (vercel.json) and every 15 minutes by the external
 * caller, both with "Authorization: Bearer <CRON_SECRET>". Never more often than every 15 minutes:
 * a per-minute schedule once exhausted a free database plan.
 */
async function handle(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503, headers: noStore });
  if (!isCronAuthorised(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ error: 'Unauthorised.' }, { status: 401, headers: noStore });
  }
  const db = getServiceClient();
  if (!db) return NextResponse.json({ error: 'Cron is not configured.' }, { status: 503, headers: noStore });

  try {
    const result = await runCloseAuctions({ db, send: sendEmail });
    return NextResponse.json({ ok: true, ...result }, { headers: noStore });
  } catch (error) {
    console.error(`[cron] close-auctions failed: ${error instanceof Error ? error.message : error}`);
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503, headers: noStore });
  }
}

export const GET = handle;
export const POST = handle;
