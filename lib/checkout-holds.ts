import type { SupabaseClient } from '@supabase/supabase-js';
import type Stripe from 'stripe';
import type { ReserveResult } from '@/types';
import { FEES } from './constants';
import type { LeadResult } from './leads';
import { holdErrorResponse } from './stripe-webhook';

/** Checkouts that sell or reserve one unique item, so they hold it first (spec 2.8). */
export type HoldKind = 'direct_buy' | 'hold_deposit' | 'auction_settlement';

export const CHECKOUT_MESSAGES = {
  preparing: 'Your payment page is being prepared. Please wait a moment and try again.',
  bankTransferAwaited: 'Your bank transfer is awaited. The item stays reserved for you; our concierge will confirm when the money arrives.',
  alreadyPaid: 'Your payment for this item has been received. Our concierge will be in touch shortly.',
  tooManyHolds: 'Too many reservations have been started from your connection. Please try again later or contact the concierge desk.',
  sessionUnavailable: 'We could not open your payment page just now. Please try again in a few minutes.',
} as const;

/** Hold deposit line description (spec 2.11): promises only what the Platform controls. */
export function holdDepositDescription(days: number): string {
  return `Refundable hold deposit. Once it is received, we will not offer this item to anyone else on RequestLuxury for ${days} days, and we ask the dealer to hold it for you. Credited against the price, or refunded if you do not proceed.`;
}

export function lineItem(name: string, description: string, currency: string, unitAmount: number): Stripe.Checkout.SessionCreateParams.LineItem {
  return { quantity: 1, price_data: { currency, unit_amount: unitAmount, product_data: { name, description } } };
}

/**
 * Stripe lines for a listing checkout: the price (or deposit, or hammer price), then the fee, then
 * the VAT on the fee. A line is left out when its amount is 0, so with VAT off there is no VAT line.
 */
export function listingLineItems(p: {
  currency: string;
  reference: string;
  base: { label: string; description: string; minor: number };
  fee: { label: string; minor: number };
  vat: { label: string; minor: number };
}): Stripe.Checkout.SessionCreateParams.LineItem[] {
  const items = [lineItem(p.base.label, p.base.description || `Ref ${p.reference}`, p.currency, p.base.minor)];
  if (p.fee.minor > 0) items.push(lineItem(p.fee.label, `Ref ${p.reference}`, p.currency, p.fee.minor));
  if (p.vat.minor > 0) items.push(lineItem(p.vat.label, `Ref ${p.reference}`, p.currency, p.vat.minor));
  return items;
}

/**
 * The payment-intent part of a listing checkout. With Stripe Connect the payment goes to the
 * dealer's account and the platform keeps the fee (Buyer's Service Fee or Winning Bidder Premium)
 * plus the VAT on it, which the platform owes.
 */
export function listingPaymentIntentData(p: {
  metadata: Record<string, string>;
  description: string;
  connectedAccount: string | null;
  feeMinor: number;
  vatMinor: number;
}): Stripe.Checkout.SessionCreateParams.PaymentIntentData {
  const data: Stripe.Checkout.SessionCreateParams.PaymentIntentData = { metadata: p.metadata, description: p.description };
  if (p.connectedAccount) {
    data.transfer_data = { destination: p.connectedAccount };
    data.application_fee_amount = p.feeMinor + p.vatMinor;
    p.metadata.connected_account = p.connectedAccount;
  }
  return data;
}

export interface CheckoutAnswer {
  status: number;
  body: Record<string, unknown>;
}

export interface HeldCheckoutInput {
  listingId: string;
  kind: HoldKind;
  /** Lower-cased buyer email. */
  email: string;
  userId: string | null;
  ip: string;
}

export interface HeldCheckoutDeps {
  /** Service client (reserve_listing and the hold functions are service only). */
  db: Pick<SupabaseClient, 'rpc'>;
  /** Stripe's Checkout Sessions API (retrieve and expire). */
  sessions: Pick<Stripe['checkout']['sessions'], 'retrieve' | 'expire'>;
  /** Registers the protected lead; called only once a hold is in place. */
  register: () => Promise<LeadResult>;
  /** Creates the Stripe session for this hold and lead reference. */
  createSession: (p: { holdId: string; reference: string }) => Promise<Stripe.Checkout.Session>;
  /** checkRateLimit from lib/rate-limit.ts. */
  rateLimit: (key: string, max: number, windowSeconds: number) => Promise<boolean>;
  /** The message for the off-line answer when the payment page cannot be opened. */
  offlineMessage: (reference: string) => string;
  now?: () => number;
}

/** Seconds since the epoch (Stripe) to ISO 8601. */
function stripeTime(seconds: number | null | undefined, fallbackMs: number): string {
  return new Date(seconds ? seconds * 1000 : fallbackMs).toISOString();
}

/**
 * Steps 6-11 of the checkout algorithm: reserve the item for this buyer before anything else, resume
 * an open payment page instead of opening a second one, and release the hold whenever a later step
 * fails, so a failed or abandoned checkout never blocks the item. The caller has already validated
 * the request, computed the amounts and ruled out the off-line answers (no Stripe, over the limit).
 */
export async function startHeldCheckout(deps: HeldCheckoutDeps, input: HeldCheckoutInput): Promise<CheckoutAnswer> {
  const now = deps.now ?? Date.now;

  const release = async (holdId: string) => {
    try {
      const { error } = await deps.db.rpc('release_listing_hold', { p_hold_id: holdId });
      if (error) console.error(`[checkout] release_listing_hold failed: ${error.message}`);
    } catch (error) {
      console.error(`[checkout] release_listing_hold failed: ${error instanceof Error ? error.message : error}`);
    }
  };
  const expireSession = async (sessionId: string) => {
    try {
      await deps.sessions.expire(sessionId);
    } catch (error) {
      console.warn(`[checkout] could not expire session ${sessionId}: ${error instanceof Error ? error.message : error}`);
    }
  };

  let hold: ReserveResult | null = null;
  // Step 6, at most twice: a stale hold of this buyer is released once and the item reserved again.
  for (let attempt = 0; attempt < 2 && !hold; attempt += 1) {
    const { data, error } = await deps.db.rpc('reserve_listing', {
      p_listing_id: input.listingId,
      p_kind: input.kind,
      p_buyer_email: input.email,
      p_buyer_id: input.userId,
      p_minutes: FEES.checkoutHoldMinutes,
    });
    if (error) {
      const answer = holdErrorResponse(error);
      return { status: answer.status, body: answer.body };
    }
    const result = data as ReserveResult;
    if (!result.existing) {
      hold = result;
      break;
    }

    // Step 7: this buyer already holds the item.
    if (result.stripe_session_id) {
      let session: Stripe.Checkout.Session;
      try {
        session = await deps.sessions.retrieve(result.stripe_session_id);
      } catch (error) {
        console.error(`[checkout] could not retrieve session: ${error instanceof Error ? error.message : error}`);
        return { status: 503, body: { error: CHECKOUT_MESSAGES.sessionUnavailable } };
      }
      if (session.status === 'open' && session.url) {
        return { status: 200, body: { url: session.url, reference: session.metadata?.lead_reference ?? '', resumed: true } };
      }
      if (session.status === 'complete') {
        // Paid by card: the webhook settles it. Unpaid: a bank transfer is on its way; the hold stays.
        const paid = session.payment_status === 'paid' || session.payment_status === 'no_payment_required';
        return { status: 409, body: { error: paid ? CHECKOUT_MESSAGES.alreadyPaid : CHECKOUT_MESSAGES.bankTransferAwaited } };
      }
      // Expired (or open without a page): release and reserve again, once.
      if (attempt > 0) break;
      await release(result.hold_id);
      continue;
    }

    const ageMs = now() - Date.parse(result.created_at);
    if (!(ageMs >= FEES.holdPreparingSeconds * 1000)) {
      // A double click: the first request is still opening the payment page.
      return { status: 409, body: { error: CHECKOUT_MESSAGES.preparing } };
    }
    if (attempt > 0) break;
    await release(result.hold_id);
  }
  if (!hold) return { status: 409, body: { error: CHECKOUT_MESSAGES.preparing } };
  const holdId = hold.hold_id;

  // Step 8: a new hold for a sale or deposit counts against the connection's hourly allowance.
  if (input.kind !== 'auction_settlement' && !(await deps.rateLimit(`hold:ip:${input.ip}`, 3, 3600))) {
    await release(holdId);
    return { status: 429, body: { error: CHECKOUT_MESSAGES.tooManyHolds } };
  }

  // Step 9: the protected lead.
  const lead = await deps.register();
  if (!lead.ok) {
    await release(holdId);
    return { status: lead.status, body: { error: lead.error } };
  }
  const reference = lead.receipt.reference;

  // Step 10: the payment page.
  let session: Stripe.Checkout.Session;
  try {
    session = await deps.createSession({ holdId, reference });
  } catch (error) {
    console.error(`[checkout] ${input.kind}: ${error instanceof Error ? error.message : error}`);
    await release(holdId);
    return { status: 200, body: { reference, message: deps.offlineMessage(reference) } };
  }

  // Step 11: tie the session to the hold; the hold then lasts until the session expires plus 5 minutes.
  const { data: attached, error: attachError } = await deps.db.rpc('attach_hold_session', {
    p_hold_id: holdId,
    p_session_id: session.id,
    p_session_expires_at: stripeTime(session.expires_at, now() + FEES.checkoutSessionMinutes * 60_000),
  });
  if (attachError) {
    console.error(`[checkout] attach_hold_session failed: ${attachError.message}`);
    await expireSession(session.id);
    await release(holdId);
    return { status: 200, body: { reference, message: deps.offlineMessage(reference) } };
  }
  if (attached !== true) {
    // Another request attached its session first; this one is closed so only one page can be paid.
    await expireSession(session.id);
    return { status: 409, body: { error: CHECKOUT_MESSAGES.preparing } };
  }
  return { status: 200, body: { url: session.url, reference } };
}
