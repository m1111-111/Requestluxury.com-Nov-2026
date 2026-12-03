import { NextResponse, after } from 'next/server';
import { closeAuctionArgs } from '@/lib/auction-close';
import { holdDepositDescription, lineItem, listingLineItems, listingPaymentIntentData, startHeldCheckout, type HoldKind } from '@/lib/checkout-holds';
import { getSessionContext } from '@/lib/auth';
import { FEES, SITE } from '@/lib/constants';
import { LISTING_COLUMNS } from '@/lib/data';
import { getRates } from '@/lib/fx';
import { formatNumber } from '@/lib/format';
import { sendLeadEmails, submitLead, type LeadInput } from '@/lib/leads';
import { buyerFeeVatRate, directBuyAmounts, percentLabel, roundUsd } from '@/lib/money';
import { checkRateLimit, clientIp } from '@/lib/rate-limit';
import { chargeCurrency, createCheckoutSession, getStripe, isStripeLive, usdToMinor } from '@/lib/stripe';
import { getWriteClient } from '@/lib/supabase/actor';
import { getPublicClient } from '@/lib/supabase/public';
import { createServerSupabase } from '@/lib/supabase/server';
import { getServiceClient } from '@/lib/supabase/service';
import { cleanText, isEmail, isUuid, readJson } from '@/lib/validation';
import type { AuctionResultStatus, AuctionState, Listing, ManagedDealer } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Kind = 'showroom_deposit' | HoldKind | 'dealer_subscription';
const KINDS: Kind[] = ['showroom_deposit', 'direct_buy', 'hold_deposit', 'auction_settlement', 'dealer_subscription'];

/** The winner's frozen result, read with the session client (row-level security: winner or admin only). */
interface SettlementRow {
  id: string;
  listing_title: string;
  listing_slug: string | null;
  outcome: string;
  status: AuctionResultStatus;
  winner_id: string | null;
  winner_paddle: string | null;
  invoice_number: string | null;
  hammer_price_usd: number;
  premium_rate: number;
  premium_usd: number;
  vat_rate: number;
  vat_usd: number;
}

function fail(error: string, status: number) {
  return NextResponse.json({ error }, { status });
}

/** A registered request that will be completed by the concierge rather than online. */
function offline(reference: string, message: string) {
  return NextResponse.json({ reference, message });
}

/**
 * Creates a Stripe Checkout Session for:
 *  - showroom_deposit    £750 deposit on the £1,500 custom showroom build (invoice issued by Stripe Billing)
 *  - dealer_subscription Pro / Elite dealer plans (Stripe Billing subscription)
 *  - direct_buy          listed price + 3.5% Buyer's Service Fee (+ VAT on the fee when VAT is on), paid out to the dealer through Connect
 *  - hold_deposit        refundable hold deposit; the item is held for the listing's hold period once it is paid
 *  - auction_settlement  the invoice frozen at close (hammer + premium + VAT on the premium), for the winning bidder only
 * The three listing checkouts reserve the item before anything else (lib/checkout-holds.ts), so two buyers
 * can never pay for the same item. Every checkout registers a protected lead, so nothing is lost if payment
 * is abandoned.
 */
export async function POST(request: Request) {
  const ip = clientIp(request);
  if (!(await checkRateLimit(`checkout:ip:${ip}`, 8, 60))) return fail('Too many attempts. Please wait a moment and try again.', 429);

  const body = await readJson(request);
  const kind = body?.kind as Kind;
  if (!body || !KINDS.includes(kind)) return fail('Invalid request.', 400);

  const name = cleanText(body.name, 160);
  const email = cleanText(body.email, 320).toLowerCase();
  if (name.length < 2) return fail('Please enter your name.', 400);
  if (!isEmail(email)) return fail('Please enter a valid email address.', 400);

  const stripe = getStripe();
  const successUrl = `${SITE.url}/checkout/success?session_id={CHECKOUT_SESSION_ID}`;

  const register = async (input: LeadInput, listingTitle: string | null) => {
    const writer = await getWriteClient();
    const result = await submitLead(input, writer?.client);
    if (result.ok) {
      const receipt = result.receipt;
      after(() =>
        sendLeadEmails(receipt, {
          leadType: input.leadType,
          name: input.name,
          email: input.email,
          phone: input.phone,
          message: input.message,
          listingTitle,
          details: Object.entries(input.metadata).map(([key, value]) => [key.replace(/_/g, ' '), String(value)] as [string, string]),
        }),
      );
    }
    return result;
  };

  // ── B2B: custom showroom deposit ───────────────────────────────────────────
  if (kind === 'showroom_deposit') {
    const company = cleanText(body.company, 160);
    if (company.length < 2) return fail('Please enter your company name.', 400);
    const lead = await register(
      {
        leadType: 'b2b_web_build',
        name,
        email,
        phone: cleanText(body.phone, 40),
        message: cleanText(body.message, 2000) || 'Custom 5-Day Luxury Showroom & AI WhatsApp Build.',
        listingId: null,
        metadata: { company, website: cleanText(body.website_url, 300), package: 'custom-showroom', deposit_gbp: FEES.showroomDepositGbp },
      },
      null,
    );
    if (!lead.ok) return fail(lead.error, lead.status);
    const reference = lead.receipt.reference;
    if (!stripe) {
      return offline(reference, `Your build request is registered as ${reference}. Online payment is being enabled; our concierge will email a secure link for the £${FEES.showroomDepositGbp} deposit.`);
    }
    try {
      const metadata = { kind, lead_reference: reference, buyer_email: email, company };
      const session = await createCheckoutSession(
        stripe,
        {
          mode: 'payment',
          customer_email: email,
          client_reference_id: reference,
          line_items: [
            lineItem(
              'Custom 5-Day Luxury Showroom & AI WhatsApp Build: 50% deposit',
              `Deposit towards the £${formatNumber(FEES.showroomPriceGbp)} build for ${company}. Balance due on delivery. Ref ${reference}.`,
              'gbp',
              FEES.showroomDepositGbp * 100,
            ),
          ],
          invoice_creation: { enabled: true, invoice_data: { description: `Custom showroom build deposit, ref ${reference}`, metadata } },
          metadata,
          payment_intent_data: { metadata, description: `Showroom build deposit ${reference}` },
          success_url: successUrl,
          cancel_url: `${SITE.url}/checkout/cancelled?from=sell-with-us`,
        },
        { currency: 'gbp', email, name },
      );
      return NextResponse.json({ url: session.url, reference });
    } catch (error) {
      console.error(`[checkout] showroom deposit: ${error instanceof Error ? error.message : error}`);
      return offline(reference, `Your build request is registered as ${reference}. We could not open the payment page just now, so our concierge will email you a secure payment link.`);
    }
  }

  // ── B2B: dealer plan subscription ──────────────────────────────────────────
  if (kind === 'dealer_subscription') {
    const tier = body.tier === 'elite' ? 'elite' : body.tier === 'pro' ? 'pro' : null;
    if (!tier) return fail('Choose the Pro or Elite plan.', 400);
    const context = await getSessionContext();
    if (!context) return fail('Please sign in to manage your plan.', 401);
    const { data } = await context.supabase.rpc('manage_dealers');
    const dealer = ((data ?? []) as ManagedDealer[]).find((item) => item.owner_id === context.user.id);
    if (!dealer) return fail('No dealer profile is linked to this account.', 403);
    if (!stripe) return fail('Online billing is being enabled. Please contact the concierge desk to change plan.', 503);
    try {
      const metadata = { kind, dealer_id: dealer.id, tier };
      const session = await stripe.checkout.sessions.create({
        mode: 'subscription',
        customer_email: context.user.email ?? email,
        client_reference_id: dealer.id,
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'gbp',
              unit_amount: FEES.dealerPlansGbp[tier] * 100,
              recurring: { interval: 'month' },
              product_data: { name: `RequestLuxury ${tier === 'elite' ? 'Elite' : 'Pro'} Partner plan`, description: dealer.company_name },
            },
          },
        ],
        metadata,
        subscription_data: { metadata },
        success_url: successUrl,
        cancel_url: `${SITE.url}/dealer`,
      });
      return NextResponse.json({ url: session.url });
    } catch (error) {
      console.error(`[checkout] dealer subscription: ${error instanceof Error ? error.message : error}`);
      return fail('We could not open the billing page. Please try again shortly.', 502);
    }
  }

  // ── Listing checkouts (each reserves the item first) ───────────────────────
  if (!isUuid(body.listing_id)) return fail('Invalid listing.', 400);
  const listingId = body.listing_id;
  const vatRate = buyerFeeVatRate();

  let userId: string | null = null;
  let listingTitle = '';
  let listingSlug: string | null = null;
  let dealerId: string | null = null;
  let baseUsd = 0;
  let feeUsd = 0;
  let vatUsd = 0;
  let baseLabel = '';
  let baseDescription = '';
  let feeLabel = '';
  let vatLabel = '';

  if (kind === 'direct_buy' || kind === 'hold_deposit') {
    const publicClient = getPublicClient();
    if (!publicClient) return fail('Checkout is not connected yet. Please use the enquiry form.', 503);
    const { data: row, error: rowError } = await publicClient
      .from('listings')
      .select(LISTING_COLUMNS)
      .eq('id', listingId)
      .eq('moderation_status', 'approved')
      .maybeSingle();
    if (rowError) {
      console.error(`[checkout] listing lookup failed: ${rowError.message}`);
      return fail('Checkout is briefly unavailable. Please try again in a few minutes.', 503);
    }
    const listing = row as unknown as Listing | null;
    if (!listing) return fail('This listing is no longer available.', 404);
    if (listing.vertical === 'residences') return fail('Residences are sold by private treaty. Please request the private dossier.', 422);
    if (listing.is_showcase && isStripeLive()) return fail('This is a demonstration listing and cannot be purchased. Our Private Office can source one like it.', 422);
    listingTitle = listing.title;
    listingSlug = listing.slug;
    dealerId = listing.dealer_id;
    userId = (await getWriteClient())?.userId ?? null;

    if (kind === 'direct_buy') {
      if (listing.sale_mode !== 'direct_buy' || listing.public_price_usd === null) return fail('This listing cannot be bought online.', 422);
      const amounts = directBuyAmounts(listing.public_price_usd, FEES.buyerServiceFeeRate, vatRate);
      baseUsd = amounts.baseUsd;
      feeUsd = amounts.feeUsd;
      vatUsd = amounts.vatUsd;
      baseLabel = listing.title;
      baseDescription = `${listing.city}, ${listing.country}. Purchase price.`;
      feeLabel = `Buyer's Service Fee (${percentLabel(FEES.buyerServiceFeeRate)})`;
      vatLabel = `VAT on Buyer's Service Fee (${percentLabel(vatRate)})`;
    } else {
      if (listing.sale_mode !== 'hold_deposit' || listing.deposit_amount_usd <= 0) return fail('This listing does not offer a hold deposit.', 422);
      baseUsd = roundUsd(listing.deposit_amount_usd);
      baseLabel = `Refundable hold deposit: ${listing.title}`;
      baseDescription = holdDepositDescription(listing.hold_period_days ?? 7);
    }
  } else {
    // auction_settlement: only the winner, only the amounts frozen when the lot closed.
    const sessionClient = await createServerSupabase();
    const user = sessionClient ? (await sessionClient.auth.getUser()).data.user : null;
    if (!sessionClient || !user) return fail('Please sign in to settle your winning bid.', 401);
    userId = user.id;

    // Lazy close: a lot that has ended but not yet been closed by the cron is closed now.
    const closer = getServiceClient();
    if (closer) {
      const { error } = await closer.rpc('close_auction', { p_listing_id: listingId, ...closeAuctionArgs() });
      if (error) console.error(`[checkout] close_auction failed: ${error.message}`);
    }

    const { data: resultData, error: resultError } = await sessionClient
      .from('auction_results')
      .select('id,listing_title,listing_slug,outcome,status,winner_id,winner_paddle,invoice_number,hammer_price_usd,premium_rate,premium_usd,vat_rate,vat_usd')
      .eq('listing_id', listingId)
      .maybeSingle();
    if (resultError) {
      console.error(`[checkout] auction result lookup failed: ${resultError.message}`);
      return fail('Checkout is briefly unavailable. Please try again in a few minutes.', 503);
    }
    const result = resultData as SettlementRow | null;
    if (!result) {
      const { data: stateData } = await sessionClient.rpc('auction_state', { p_listing_id: listingId });
      const state = stateData as AuctionState | null;
      if (!state || !state.ended) return fail('This auction has not closed yet.', 422);
      return fail('Only the winning bidder can settle this lot.', 403);
    }
    if (result.winner_id !== user.id) return fail('Only the winning bidder can settle this lot.', 403);
    if (result.status === 'paid') return fail('This lot has already been paid for. Our concierge will be in touch.', 410);
    if (result.outcome === 'reserve_not_met') return fail('The reserve was not met. Our concierge will be in touch.', 422);
    if (result.status !== 'awaiting_payment') return fail('This lot can no longer be settled online. Please contact the concierge desk.', 422);

    listingTitle = result.listing_title;
    listingSlug = result.listing_slug;
    baseUsd = Number(result.hammer_price_usd);
    feeUsd = Number(result.premium_usd);
    vatUsd = Number(result.vat_usd);
    baseLabel = `Hammer price: ${result.listing_title}`;
    baseDescription = [result.winner_paddle ? `Winning bid, paddle ${result.winner_paddle}.` : 'Winning bid.', result.invoice_number ? `Invoice ${result.invoice_number}.` : '']
      .filter(Boolean)
      .join(' ');
    feeLabel = `Winning Bidder Premium (${percentLabel(Number(result.premium_rate))})`;
    vatLabel = `VAT on Winning Bidder Premium (${percentLabel(Number(result.vat_rate))})`;
  }

  const totalUsd = roundUsd(baseUsd + feeUsd + vatUsd);
  const registerCheckoutLead = () =>
    register(
      {
        leadType: 'asset_inquiry',
        name,
        email,
        phone: '',
        message: `Checkout started: ${kind.replace(/_/g, ' ')}.`,
        listingId,
        metadata: { intent: kind, amount_usd: totalUsd },
      },
      listingTitle,
    );
  const registerOffline = async (message: (reference: string) => string) => {
    const lead = await registerCheckoutLead();
    if (!lead.ok) return fail(lead.error, lead.status);
    return offline(lead.receipt.reference, message(lead.receipt.reference));
  };

  // No online payment: the request is registered and the concierge completes it. No hold is taken.
  const service = getServiceClient();
  if (!stripe || !service) {
    if (stripe && !service) console.error('[checkout] SUPABASE_SERVICE_ROLE_KEY is not set; listing checkouts fall back to the concierge.');
    return registerOffline((reference) => `Your request is registered as ${reference}. Online payment is being enabled; our concierge will send secure payment instructions by email.`);
  }

  const currency = chargeCurrency();
  const { rates, live: fxLive, asOf: fxAsOf } = await getRates();
  if (currency !== 'usd' && !fxLive) {
    // Never charge at the built-in fallback rates: the concierge sends the exact amount instead.
    console.warn('[checkout] live exchange rates unavailable; listing checkout handed to the concierge.');
    return registerOffline((reference) => `Your request is registered as ${reference}. We could not confirm today's exchange rate just now, so our concierge will send secure payment instructions by email.`);
  }
  const baseMinor = usdToMinor(baseUsd, currency, rates);
  const feeMinor = feeUsd > 0 ? usdToMinor(feeUsd, currency, rates) : 0;
  const vatMinor = vatUsd > 0 ? usdToMinor(vatUsd, currency, rates) : 0;
  if ((baseMinor + feeMinor + vatMinor) / 100 > FEES.maxOnlineChargeMajor) {
    return registerOffline((reference) => `Your request is registered as ${reference}. This amount is above the online payment limit, so our concierge will send bank-transfer instructions by email.`);
  }

  // Stripe Connect: a direct purchase is paid out to the dealer's Express account, with the Buyer's
  // Service Fee (and the VAT on it, which the platform owes) retained by the platform.
  let connectedAccount: string | null = null;
  if (kind === 'direct_buy' && dealerId) {
    const { data: dealerRow } = await service.from('dealers').select('stripe_account_id').eq('id', dealerId).maybeSingle();
    const accountId = (dealerRow as { stripe_account_id: string | null } | null)?.stripe_account_id;
    if (accountId) {
      try {
        const account = await stripe.accounts.retrieve(accountId);
        if (account.charges_enabled) connectedAccount = accountId;
      } catch (error) {
        console.warn(`[checkout] connected account unavailable: ${error instanceof Error ? error.message : error}`);
      }
    }
  }

  const createSession = ({ holdId, reference }: { holdId: string; reference: string }) => {
    const metadata: Record<string, string> = { kind, listing_id: listingId, lead_reference: reference, buyer_email: email, hold_id: holdId };
    if (currency !== 'usd') {
      // The rate used, so the amount charged can be traced back to the USD price.
      metadata.fx_usd_rate = String(rates[currency.toUpperCase() as keyof typeof rates]);
      if (fxAsOf) metadata.fx_as_of = fxAsOf;
    }
    const paymentIntentData = listingPaymentIntentData({
      metadata,
      description: `${kind.replace(/_/g, ' ')}: ${listingTitle} (${reference})`,
      connectedAccount,
      feeMinor,
      vatMinor,
    });
    const lineItems = listingLineItems({
      currency,
      reference,
      base: { label: baseLabel, description: baseDescription, minor: baseMinor },
      fee: { label: feeLabel, minor: feeMinor },
      vat: { label: vatLabel, minor: vatMinor },
    });
    return createCheckoutSession(
      stripe,
      {
        mode: 'payment',
        customer_email: email,
        client_reference_id: reference,
        line_items: lineItems,
        metadata,
        payment_intent_data: paymentIntentData,
        success_url: successUrl,
        cancel_url: listingSlug ? `${SITE.url}/checkout/cancelled?listing=${encodeURIComponent(listingSlug)}` : `${SITE.url}/checkout/cancelled`,
      },
      // Bank transfers settle to the platform balance, so they are offered when no payout split applies.
      connectedAccount ? null : { currency, email, name },
      { expiresInMinutes: FEES.checkoutSessionMinutes },
    );
  };

  const answer = await startHeldCheckout(
    {
      db: service,
      sessions: stripe.checkout.sessions,
      register: registerCheckoutLead,
      createSession,
      rateLimit: checkRateLimit,
      offlineMessage: (reference) =>
        `Your request is registered as ${reference}. We could not open the payment page just now, so our concierge will send payment instructions by email.`,
    },
    { listingId, kind, email, userId, ip },
  );
  return NextResponse.json(answer.body, { status: answer.status });
}
