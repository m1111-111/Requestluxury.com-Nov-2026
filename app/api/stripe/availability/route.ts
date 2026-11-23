import { NextResponse } from 'next/server';
import { buyerFeeVatRate } from '@/lib/money';
import { getPublicClient } from '@/lib/supabase/public';
import { isUuid } from '@/lib/validation';
import type { AvailabilityResponse, ListingAvailability } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const noStore = { 'Cache-Control': 'no-store' };

/** Whether a listing can be bought or reserved now, and the VAT rate on the buyer's fee (0 = no VAT). */
export async function GET(request: Request) {
  const listingId = new URL(request.url).searchParams.get('listing_id');
  if (!isUuid(listingId)) return NextResponse.json({ error: 'Invalid listing.' }, { status: 400, headers: noStore });

  const supabase = getPublicClient();
  if (!supabase) return NextResponse.json({ error: 'Database unavailable.' }, { status: 503, headers: { ...noStore, 'Retry-After': '120' } });

  const { data, error } = await supabase.rpc('listing_availability', { p_listing_id: listingId });
  if (error) {
    console.error(`[availability] listing_availability failed: ${error.message}`);
    return NextResponse.json({ error: 'Database unavailable.' }, { status: 503, headers: { ...noStore, 'Retry-After': '120' } });
  }
  const availability = data as ListingAvailability | null;
  if (!availability) return NextResponse.json({ error: 'Listing not found.' }, { status: 404, headers: noStore });

  const body: AvailabilityResponse = {
    status: availability.status,
    reserved_until: availability.reserved_until ?? null,
    fee_vat_rate: buyerFeeVatRate(),
  };
  return NextResponse.json(body, { headers: noStore });
}
