import { NextResponse } from 'next/server';
import type Stripe from 'stripe';
import { sendEmail } from '@/lib/email';
import { getStripe } from '@/lib/stripe';
import { handleStripeEvent } from '@/lib/stripe-webhook';
import { getServiceClient } from '@/lib/supabase/service';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Stripe webhook. Add the endpoint https://requestluxury.com/api/stripe/webhook in the
 * Stripe Dashboard with these events:
 *   checkout.session.completed, checkout.session.async_payment_succeeded,
 *   checkout.session.async_payment_failed, checkout.session.expired,
 *   customer.subscription.deleted, charge.refunded
 * The signature is verified with STRIPE_WEBHOOK_SECRET before anything is trusted. Each event is
 * handled once (lib/stripe-webhook.ts); a redelivery of a handled event is answered as a duplicate.
 */
export async function POST(request: Request) {
  const stripe = getStripe();
  const secret = process.env.STRIPE_WEBHOOK_SECRET ?? '';
  if (!stripe || !secret) return NextResponse.json({ error: 'Stripe is not configured.' }, { status: 503 });

  const signature = request.headers.get('stripe-signature');
  if (!signature) return NextResponse.json({ error: 'Missing signature.' }, { status: 400 });

  let event: Stripe.Event;
  try {
    event = await stripe.webhooks.constructEventAsync(await request.text(), signature, secret);
  } catch (error) {
    console.warn(`[stripe-webhook] signature check failed: ${error instanceof Error ? error.message : error}`);
    return NextResponse.json({ error: 'Invalid signature.' }, { status: 400 });
  }

  const supabase = getServiceClient();
  if (!supabase) {
    // Responding 503 makes Stripe retry, so no payment is lost while the key is being added.
    console.error('[stripe-webhook] SUPABASE_SERVICE_ROLE_KEY is not set; the event will be retried by Stripe.');
    return NextResponse.json({ error: 'Database is not configured.' }, { status: 503 });
  }

  const result = await handleStripeEvent(event, { db: supabase, send: sendEmail });
  return NextResponse.json(result.body, { status: result.httpStatus });
}
