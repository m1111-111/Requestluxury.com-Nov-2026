import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { CheckoutApplyResult, PaymentStatus, StripeEventClaim } from '@/types';
import { paymentNotificationEmail, type EmailMessage, type EmailResult } from './email';
import { paymentConflictEmail } from './email-money';
import { formatLondonTime } from './money';
import { formatMinor } from './stripe';
import { isUuid } from './validation';

type Db = Pick<SupabaseClient, 'rpc' | 'from'>;

export interface StripeEventDeps {
  /** The service client itself, never a detached method. */
  db: Db;
  send: (m: EmailMessage) => Promise<EmailResult>;
}

export interface StripeEventResult {
  httpStatus: 200 | 409 | 500;
  body: Record<string, unknown>;
}

/** The Checkout Session events and the payment outcome each one records. */
function sessionOutcome(event: Stripe.Event): { session: Stripe.Checkout.Session; outcome: Exclude<PaymentStatus, 'refunded'> } | null {
  switch (event.type) {
    case 'checkout.session.completed':
      // Bank transfers complete the session before the money arrives.
      return { session: event.data.object, outcome: event.data.object.payment_status === 'unpaid' ? 'pending' : 'paid' };
    case 'checkout.session.async_payment_succeeded':
      return { session: event.data.object, outcome: 'paid' };
    case 'checkout.session.async_payment_failed':
      return { session: event.data.object, outcome: 'failed' };
    case 'checkout.session.expired':
      return { session: event.data.object, outcome: 'expired' };
    default:
      return null;
  }
}

async function rpc<T>(db: Db, fn: string, args: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

/**
 * Sends one email under a claim: the claim makes it go out once however often Stripe redelivers;
 * a failed send gives the claim back so the retry sends it. Returns an error text, or null.
 */
async function sendClaimed(deps: StripeEventDeps, target: 'payment' | 'payment_attention', id: string, message: () => EmailMessage): Promise<string | null> {
  const claimed = await rpc<boolean>(deps.db, 'claim_notification', { p_target: target, p_id: id });
  if (claimed !== true) return null;
  const result = await deps.send(message());
  if (result.ok) return null;
  await rpc<void>(deps.db, 'release_notification', { p_target: target, p_id: id });
  return `${target} email not sent: ${result.error ?? 'unknown error'}`;
}

/**
 * Records the session and every database side effect in one transaction (apply_checkout_session),
 * then sends the emails that are due. Nothing is refunded here: a second payment for a sold item
 * is flagged for the concierge desk, who refunds it in the Stripe Dashboard.
 */
async function applySession(deps: StripeEventDeps, session: Stripe.Checkout.Session, outcome: Exclude<PaymentStatus, 'refunded'>): Promise<void> {
  const metadata = session.metadata ?? {};
  const buyerEmail = session.customer_details?.email ?? session.customer_email ?? metadata.buyer_email ?? null;
  const intent = typeof session.payment_intent === 'string' ? session.payment_intent : (session.payment_intent?.id ?? null);

  const result = await rpc<CheckoutApplyResult | null>(deps.db, 'apply_checkout_session', {
    p_session_id: session.id,
    p_payment_intent_id: intent,
    p_outcome: outcome,
    p_metadata: metadata,
    p_buyer_email: buyerEmail,
    p_amount_total: (session.amount_total ?? 0) / 100,
    p_currency: session.currency ?? 'gbp',
  });
  if (!result || result.ignored || !isUuid(result.payment_id)) return;
  const paymentId = result.payment_id;
  const amount = formatMinor(session.amount_total, session.currency);

  const failures: string[] = [];
  const paymentFailure = await sendClaimed(deps, 'payment', paymentId, () => ({
    ...paymentNotificationEmail({
      kind: result.kind ?? metadata.kind ?? 'payment',
      status: result.status ?? outcome,
      amount,
      buyerEmail,
      reference: metadata.lead_reference ?? null,
      listingTitle: result.listing_title,
    }),
    template: 'payment_notification',
    related: { type: 'payment', id: paymentId },
  }));
  if (paymentFailure) failures.push(paymentFailure);

  if (result.needs_attention) {
    const attentionFailure = await sendClaimed(deps, 'payment_attention', paymentId, () =>
      paymentConflictEmail({ sessionId: session.id, listingTitle: result.listing_title, amount, buyerEmail }),
    );
    if (attentionFailure) failures.push(attentionFailure);
  }
  if (failures.length > 0) throw new Error(failures.join('; '));
}

/**
 * Handles one verified Stripe event (spec 2.9). stripe_event_begin makes a redelivered event that
 * was fully handled a no-op ('done'), and answers 409 while another delivery of it is still being
 * handled ('busy') so Stripe retries later. Any failure is recorded and answered 500, so Stripe
 * retries; every step is idempotent and the email claims stop repeats.
 */
export async function handleStripeEvent(event: Stripe.Event, deps: StripeEventDeps): Promise<StripeEventResult> {
  let claim: StripeEventClaim;
  try {
    claim = await rpc<StripeEventClaim>(deps.db, 'stripe_event_begin', { p_event_id: event.id, p_type: event.type });
  } catch (error) {
    console.error(`[stripe-webhook] ${event.type}: ${error instanceof Error ? error.message : error}`);
    return { httpStatus: 500, body: { error: 'Handler failed.' } };
  }
  if (claim === 'done') return { httpStatus: 200, body: { received: true, duplicate: true } };
  if (claim === 'busy') return { httpStatus: 409, body: { error: 'Event is being processed.' } };

  try {
    const checkout = sessionOutcome(event);
    if (checkout) {
      await applySession(deps, checkout.session, checkout.outcome);
    } else if (event.type === 'customer.subscription.deleted') {
      const dealerId = event.data.object.metadata?.dealer_id;
      if (isUuid(dealerId)) {
        const { error } = await deps.db.from('dealers').update({ subscription_tier: 'founding_free' }).eq('id', dealerId);
        if (error) throw new Error(`dealer plan update failed: ${error.message}`);
      }
    } else if (event.type === 'charge.refunded') {
      const intent = event.data.object.payment_intent;
      const intentId = typeof intent === 'string' ? intent : intent?.id;
      if (intentId && event.data.object.refunded) {
        // Marks a paid payment refunded and releases a refunded hold deposit's reservation. The
        // refund is also kept, so a payment that is recorded after this event is marked refunded too.
        await rpc<unknown>(deps.db, 'record_charge_refund', { p_payment_intent_id: intentId, p_event_id: event.id });
      }
    }
    await rpc<void>(deps.db, 'stripe_event_finish', { p_event_id: event.id, p_ok: true, p_error: null });
    return { httpStatus: 200, body: { received: true } };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`[stripe-webhook] ${event.type} failed: ${message}`);
    try {
      await rpc<void>(deps.db, 'stripe_event_finish', { p_event_id: event.id, p_ok: false, p_error: message.slice(0, 1000) });
    } catch (finishError) {
      console.error(`[stripe-webhook] stripe_event_finish failed: ${finishError instanceof Error ? finishError.message : finishError}`);
    }
    return { httpStatus: 500, body: { error: 'Handler failed.' } };
  }
}

export const HOLD_MESSAGES = {
  sold: 'This item has been sold.',
  anotherHold: 'You already have another item reserved. Please complete that payment first, or try again once its reservation ends.',
  unavailable: 'This listing is no longer available.',
  notWinner: 'Only the winning bidder can settle this lot.',
  failed: 'We could not reserve this item just now. Please try again shortly or contact the concierge desk.',
} as const;

/** "This item is reserved by another buyer until 14:05 on 23 November 2026. …" (UK time). */
export function reservedMessage(reservedUntil: string | null | undefined): string {
  const until = reservedUntil ? formatLondonTime(reservedUntil) : '';
  return until
    ? `This item is reserved by another buyer until ${until}. Our concierge can tell you if it becomes available.`
    : 'This item is reserved by another buyer.';
}

/**
 * Maps an error from reserve_listing to the buyer's answer. PT409 carries the other hold's expiry
 * (ISO 8601) in `details`, empty while a bank transfer is pending. 403 and 422 are returned for the
 * database's "not the winner" (42501) and "not available" (22023) answers.
 */
export function holdErrorResponse(error: { code?: string; message: string; details?: string | null }): {
  status: 409 | 410 | 429 | 403 | 422 | 500;
  body: { error: string; reserved_until?: string };
} {
  switch (error.code) {
    case 'PT409': {
      const until = (error.details ?? '').trim();
      return until ? { status: 409, body: { error: reservedMessage(until), reserved_until: until } } : { status: 409, body: { error: reservedMessage(null) } };
    }
    case 'PT410':
      return { status: 410, body: { error: HOLD_MESSAGES.sold } };
    case 'PT429':
      return { status: 429, body: { error: HOLD_MESSAGES.anotherHold } };
    case '42501':
      return { status: 403, body: { error: HOLD_MESSAGES.notWinner } };
    case '22023':
      return { status: 422, body: { error: HOLD_MESSAGES.unavailable } };
    default:
      console.error(`[checkout] reserve_listing failed: ${error.message}`);
      return { status: 500, body: { error: HOLD_MESSAGES.failed } };
  }
}
