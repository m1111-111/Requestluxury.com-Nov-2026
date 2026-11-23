import { NextResponse } from 'next/server';
import { isVertical } from '@/lib/constants';
import { checkRateLimit, clientIp, visitorCountry } from '@/lib/rate-limit';
import { getPublicClient } from '@/lib/supabase/public';
import { getServiceClient } from '@/lib/supabase/service';
import { cleanText, isUuid, readJson } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Records a banner impression, stamped server-side with the visitor country
 * (x-vercel-ip-country). Counted at most once per visitor address per sponsor every
 * 30 minutes. The sponsor is looked up with the public client (active sponsors
 * only); the event is written with the service client, because visitors may no
 * longer insert into sponsor_events directly.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  if (!(await checkRateLimit(`imp:ip:${ip}`, 60, 60))) return new NextResponse(null, { status: 204 });
  const body = await readJson(request, 2000);
  if (!body || !isUuid(body.sponsor_id)) return new NextResponse(null, { status: 204 });

  const publicClient = getPublicClient();
  if (!publicClient) return new NextResponse(null, { status: 204 });
  const { data: sponsor } = await publicClient.from('sponsors').select('id').eq('id', body.sponsor_id).eq('is_active', true).maybeSingle();
  if (!sponsor) return new NextResponse(null, { status: 204 });

  if (!(await checkRateLimit(`imp:${body.sponsor_id}:ip:${ip}`, 1, 1800))) return new NextResponse(null, { status: 204 });

  const placement = cleanText(body.vertical, 40);
  const path = cleanText(body.path, 300);
  const writer = getServiceClient() ?? publicClient;
  const { error } = await writer.from('sponsor_events').insert({
    sponsor_id: body.sponsor_id,
    event_type: 'impression',
    country: visitorCountry(request),
    vertical: isVertical(placement) || placement === 'home' ? placement : null,
    path: path.startsWith('/') ? path : null,
  });
  if (error) console.error(`[sponsor-events] ${error.message}`);
  return new NextResponse(null, { status: 204 });
}
