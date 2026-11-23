import { NextResponse, after } from 'next/server';
import { SITE } from '@/lib/constants';
import { TOO_MANY_REQUESTS, metadataDetails, parseLeadInput, sendLeadEmails, submitLead } from '@/lib/leads';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { getPublicClient } from '@/lib/supabase/public';
import { readJson, whatsappDigits } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function tooMany() {
  return NextResponse.json({ error: TOO_MANY_REQUESTS }, { status: 429 });
}

/**
 * Registers a lead from any public form (asset enquiry, WhatsApp click, charter,
 * sourcing, concierge). Responds with the protected reference and, for WhatsApp
 * enquiries, a ready-to-open wa.me link. Stay enquiries have their own route.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  if (!(await checkRateLimit(`leads:ip:${ip}`, 10, 60)) || !(await checkRateLimit(`leads-hour:ip:${ip}`, 30, 3600))) {
    return tooMany();
  }

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  // Honeypot field: people never see it, bots fill it in.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }
  if (body.lead_type === 'stay_enquiry') {
    return NextResponse.json({ error: 'Please use the stays enquiry form.' }, { status: 400 });
  }

  const parsed = parseLeadInput(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const input = parsed.input;

  if (input.leadType === 'whatsapp_click' && !(await checkRateLimit(`wa:ip:${ip}`, 10, 3600))) {
    return tooMany();
  }

  // Written as the signed-in member, or through the service client for a visitor.
  const result = await submitLead(input);
  if (!result.ok) {
    const headers = result.status === 503 ? { 'Retry-After': '120' } : undefined;
    return NextResponse.json({ error: result.error }, { status: result.status, headers });
  }
  const receipt = result.receipt;

  let listing: { title: string; slug: string } | null = null;
  const publicClient = getPublicClient();
  if (input.listingId && publicClient) {
    const { data } = await publicClient.from('listings').select('title,slug').eq('id', input.listingId).maybeSingle();
    listing = (data as { title: string; slug: string } | null) ?? null;
  }
  const listingUrl = listing ? `${SITE.url}/listing/${listing.slug}` : null;

  // The lead is registered and the desk notified either way; the buyer's
  // confirmation is limited per address so the form cannot be used to send mail.
  const confirmToBuyer = input.leadType !== 'whatsapp_click' && (await checkRateLimit(`confirm:email:${input.email}`, 3, 86400));

  after(() =>
    sendLeadEmails(
      receipt,
      {
        leadType: input.leadType,
        name: input.name,
        email: input.email,
        phone: input.phone,
        message: input.message,
        listingTitle: listing?.title ?? null,
        listingUrl,
        details: metadataDetails(input.metadata),
      },
      { confirmToBuyer },
    ),
  );

  let whatsappUrl: string | null = null;
  if (input.leadType === 'whatsapp_click') {
    const digits = whatsappDigits(receipt.dealer_whatsapp) || SITE.whatsapp;
    if (digits) {
      const text = listing
        ? `Hello, I am enquiring about "${listing.title}" on RequestLuxury (ref ${receipt.reference}). ${listingUrl}`
        : `Hello, I have an enquiry via RequestLuxury (ref ${receipt.reference}).`;
      whatsappUrl = `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
    }
  }

  return NextResponse.json({
    receipt: {
      id: receipt.id,
      reference: receipt.reference,
      protection_expires_at: receipt.protection_expires_at,
      lead_fee_tier_gbp: 0,
      dealer_name: receipt.dealer_name,
      dealer_whatsapp: null,
    },
    whatsapp_url: whatsappUrl,
  });
}
