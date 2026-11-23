import { NextResponse } from 'next/server';
import { getListingsByIds, isDataUnavailable } from '@/lib/data';
import { isUuid } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Returns approved listings by id, for the visitor's saved shortlist. */
export async function GET(request: Request) {
  const raw = new URL(request.url).searchParams.get('ids') ?? '';
  const ids = raw.split(',').filter(isUuid).slice(0, 60);
  let listings;
  try {
    listings = await getListingsByIds(ids);
  } catch (error) {
    if (!isDataUnavailable(error)) throw error;
    // The database is not answering: say so rather than return an empty shortlist.
    return NextResponse.json(
      { error: 'Listings are temporarily unavailable. Please try again in a few minutes.' },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '120' } },
    );
  }
  const order = new Map(ids.map((id, index) => [id, index]));
  listings.sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
  return NextResponse.json({ listings }, { headers: { 'Cache-Control': 'private, max-age=30' } });
}
