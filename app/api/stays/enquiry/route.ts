import { NextResponse, after } from 'next/server';
import { sendEmail, stayEnquiryConfirmationEmail } from '@/lib/email';
import { metadataDetails, sendLeadEmails, submitLead } from '@/lib/leads';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { parseStayEnquiry } from '@/lib/stays';
import { getWriteClient } from '@/lib/supabase/actor';
import { readJson } from '@/lib/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TOO_MANY = 'Too many requests. Please wait a moment and try again.';

/**
 * Registers one villa, chalet or cottage enquiry (no booking, no payment). The concierge
 * desk is notified as for any lead; the guest gets the stays confirmation, at most three
 * a day per address, instead of the generic one (which speaks of terms we arrange).
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  // Two buckets, because a bucket has one window: 5 a minute and 20 an hour.
  if (!(await checkRateLimit(`stays:ip:${ip}`, 5, 60)) || !(await checkRateLimit(`stays-hour:ip:${ip}`, 20, 3600))) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 });
  }

  const body = await readJson(request);
  if (!body) return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  // Honeypot field: people never see it, bots fill it in.
  if (typeof body.website === 'string' && body.website.trim() !== '') {
    return NextResponse.json({ error: 'Invalid request.' }, { status: 400 });
  }

  const parsed = parseStayEnquiry(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const input = parsed.input;

  const result = await submitLead(input, (await getWriteClient())?.client);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error },
      { status: result.status, headers: result.status === 503 ? { 'Retry-After': '120' } : undefined },
    );
  }
  const receipt = result.receipt;

  after(async () => {
    await sendLeadEmails(
      receipt,
      {
        leadType: input.leadType,
        name: input.name,
        email: input.email,
        phone: input.phone,
        message: input.message,
        listingTitle: null,
        listingUrl: null,
        details: metadataDetails(input.metadata),
      },
      { confirmToBuyer: false },
    );
    if (await checkRateLimit(`confirm:email:${input.email}`, 3, 86_400)) {
      await sendEmail(
        stayEnquiryConfirmationEmail(receipt, {
          name: input.name,
          email: input.email,
          stayType: String(input.metadata.stay_type),
          destination: String(input.metadata.destination),
          arrival: String(input.metadata.arrival),
          departure: String(input.metadata.departure),
        }),
      );
    }
  });

  return NextResponse.json({
    receipt: {
      id: receipt.id,
      reference: receipt.reference,
      protection_expires_at: receipt.protection_expires_at,
      lead_fee_tier_gbp: 0,
      dealer_name: null,
      dealer_whatsapp: null,
    },
    whatsapp_url: null,
  });
}
