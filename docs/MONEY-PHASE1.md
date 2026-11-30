# Money in Phase 1: auctions, holds, Stripe and VAT

Written 23 November 2026 for the account owner, the accountant and the solicitor. It explains what the Phase 1 money changes do, how to switch VAT on when the time comes, and the questions that need a professional answer before go-live. The technical contract is `docs/PHASE1_SPEC.md` (problems 1, 2, 3, 7 and 8); the deploy order and the daily checks are in `docs/OPERATIONS-PHASE1.md`.

---

## 1. What changed

| Area | Before Phase 1 | After Phase 1 |
|---|---|---|
| Auction close | Nothing closed a lot. The amount was recomputed from live bids at payment time, so deleting the winning bid let the runner-up pay a lower price. | A lot closes once (`close_auction`). The hammer price, premium, VAT and total are frozen in `auction_results` with an invoice number `RLI-YYYY-NNNNN` and a payment deadline of 7 days. Settlement charges exactly the frozen total, to the winner only. |
| Winner and admin emails | None. | The winner gets "You won" (or "Reserve not met"); the concierge desk gets one summary per run. Each email is claimed before it is sent, so it goes out once. |
| Schedule | None. | `/api/cron/close-auctions`, protected by `CRON_SECRET`. Vercel calls it daily (07:00 UTC, `vercel.json`); the external caller on the home server calls it every 15 minutes. Never more often: a per-minute schedule once exhausted a free database plan. A lot that has ended is also closed the moment anyone opens its page or the winner starts checkout, so the winner can pay straight away; only the emails wait for the next run. |
| Double sale | Two buyers could pay for the same one-off item. | Checkout reserves the item first (`reserve_listing`). Only one buyer can hold it; others see "Reserved until …" or "Sold". If a second payment still arrives (for example a session opened before the upgrade), the item is not sold twice: the payment is marked `double_sale_refund_required` and the concierge desk is emailed once. A session without a reservation that does sell the item is recorded as a converted reservation, so a later payment for the same item is flagged the same way. A payment for an auction result that an admin has cancelled is flagged too and never turns the result back into a sale. |
| Refunds | Manual. | Still manual, always: code never refunds, transfers or moves money. Refund in the Stripe Dashboard. When Stripe reports a full refund (`charge.refunded`), `record_charge_refund` marks the payment refunded and releases a refunded hold deposit's reservation. The refund is also kept in `stripe_refunds`, so if it arrives before the payment itself is recorded, the payment is recorded as refunded and sells or reserves nothing. |
| Webhook | A late or repeated event could turn "paid" back into "pending"; emails repeated on every redelivery. | Each Stripe event is handled once (`stripe_event_begin` / `stripe_event_finish`). A payment can only move forward (pending → paid / failed / expired; failed or expired → paid; paid → refunded). All database effects of a payment happen in one transaction (`apply_checkout_session`). |
| Hold deposits | Reserved nothing. | A paid hold deposit keeps the item off sale on RequestLuxury for the listing's hold period (default 7 days, 1 to 60), starting when the deposit is received. We ask the dealer to hold it too. When the period ends the hold is released automatically; refunding or crediting the deposit is the concierge desk's manual job. |
| Bank transfers | | A bank transfer that has been started keeps the item reserved until Stripe reports it paid, failed or expired, for 14 days at most; after that the reservation is released automatically (`release_expired_holds`). While it is pending it counts as that email's one reservation, so one email cannot take several items off sale. After 7 days it is flagged in `/admin`, where an admin can also release any reservation by hand with a note ("Release", audited as `listing_holds.release`). If the money arrives after a release and someone else has bought the item, the payment is flagged `double_sale_refund_required`. How long Stripe keeps an unpaid transfer open is on the owner checklist. |
| VAT | None. | Configurable and **off by default**. See section 2. |

### What a buyer sees

- Checkout: "This item is reserved by another buyer until 14:05 on 23 November 2026. …" (UK time), "This item has been sold.", "Your payment page is being prepared. …" (double click), "Your bank transfer is awaited. …" (transfer started), and an open payment page is resumed rather than a second one opened.
- Listing card: "Hold period: 7 days", "Reserved until …", "Reserved", "Sold"; the buy and deposit buttons are disabled while reserved or sold.
- Auction box: "Showcase lot: illustrative only, bidding is closed."; "This auction has ended. The result is being confirmed."; for the winner, the frozen total, the payment date, "Settle via Stripe" and "View invoice".
- Invoice page `/invoice/RLI-…`: only for the winner (and admins); everyone else gets "not found".

### Off-line answers take no hold

When Stripe is not configured, the service key is missing, or the amount is above the online card limit (`FEES.maxOnlineChargeMajor`), the request is registered as a lead and the concierge sends payment instructions. No hold is taken in these cases, so the item stays on sale until the concierge confirms.

---

## 2. VAT (for the account owner)

VAT is **off**. The company's VAT registration is not confirmed, so the site charges no VAT and shows no VAT wording anywhere (Stripe lines, invoices, the listing card).

VAT switches on only when **both** environment variables are set in Vercel:

| Variable | Value | Notes |
|---|---|---|
| `BUYER_FEE_VAT_RATE` | a decimal between 0 and 0.25, for example `0.2` | Anything else (text, negative, above 0.25) keeps VAT off and logs one warning. |
| `COMPANY_VAT_NUMBER` | `GB` followed by 9 or 12 digits, for example `GB123456789` | Spaces are ignored. A placeholder such as `TBC` keeps VAT off. |

When VAT is on:

- It applies **only** to the Buyer's Service Fee (direct purchases) and the Winning Bidder Premium (auctions). It is never charged on the item price or the hammer price.
- Stripe shows an extra line, for example "VAT on Buyer's Service Fee (20%)" or "VAT on Winning Bidder Premium (20%)".
- With Stripe Connect payouts to a dealer, the platform keeps the fee **plus** its VAT (`application_fee_amount = fee + VAT`), because the platform owes that VAT.
- The listing card total reads "Total including Buyer's Service Fee and VAT on the fee".
- The invoice shows the VAT line and the VAT number.
- For an auction, the VAT rate is **frozen when the lot closes**. Changing the rate later does not change invoices already issued.

Do not switch VAT on until the accountant has answered section 4.

### Seller details on invoices

Set these in Vercel before go-live (they are shown on every invoice; unset lines are left out):

| Variable | Meaning |
|---|---|
| `COMPANY_LEGAL_NAME` | The registered company name. |
| `COMPANY_NUMBER` | The Companies House number. |
| `COMPANY_REGISTERED_OFFICE` | The registered office or a service address, on one line. **Never a home address.** |

When payment is taken in a currency other than US dollars (`STRIPE_CHECKOUT_CURRENCY`, default `gbp`), the invoice says: "Amounts are shown in US dollars. Payment is taken in GBP at the exchange rate on the day of payment."

The rate comes from the European Central Bank feed (`lib/fx.ts`). If the live rate cannot be fetched, online checkout of a listing or an auction settlement is not offered: the request is registered and the concierge desk sends payment instructions by email, so nobody is charged at the built-in fallback rates. The rate used is stored on each Stripe session (`fx_usd_rate`, `fx_as_of` in its metadata).

---

## 3. Rounding

Every amount is rounded to the cent, half away from zero, the same in the database and in the code:

- Auction: `premium = round(hammer × premium rate, 2)`, `VAT = round(premium × VAT rate, 2)`, `total = hammer + premium + VAT`.
- Direct purchase: `fee = round(price × fee rate, 2)`, `VAT = round(fee × VAT rate, 2)`.
- Each US dollar line is converted to the charge currency separately for Stripe.

Example: hammer US$250.25, premium 6%, VAT 20% gives premium US$15.02, VAT US$3.00, total US$268.27.

---

## 4. For the accountant

Please review before any VAT is switched on, and before go-live.

**Current position.** VAT is off (rate 0). Where it would apply when switched on: the Buyer's Service Fee (3.5% on direct purchases) and the Winning Bidder Premium (6% on auction hammer prices), never the item price or hammer price, which are the dealer's sale.

**Open questions**

1. **VAT registration timing.** When must the company register, and from which date would VAT be due on the fees and premiums?
2. **Auctioneer's scheme or margin scheme.** Does either apply to the Winning Bidder Premium or to any sale, given that RequestLuxury is not the seller of the assets?
3. **Place of supply for overseas buyers.** Many buyers are outside the UK. Is VAT due on the fee or premium for a buyer abroad, and what evidence of location is needed?
4. **VAT on agency commission.** Referral commissions from dealers and the stays operators' commissions (see section 5): are they standard-rated supplies by the company?
5. **When to freeze the VAT rate on an auction.** Phase 1 freezes it when the lot **closes**. Should it be frozen when the auction **starts** instead?
6. **Consumer prices.** Once registered, prices shown to consumers must include VAT. Is the current display (fee and VAT shown as separate lines, with a total including VAT) acceptable?

**Every other income line, for review**

| Income | How it is taken today |
|---|---|
| Custom showroom build deposit (£750 of £1,500) | Stripe Checkout; Stripe already creates an invoice for it. |
| Dealer plans (Pro £249, Elite £749 a month) | Stripe Billing subscription. |
| Lead fees (£25 / £75 / £150 per introduction, by price band) | Recorded in the database; invoiced to dealers outside the site. |
| Referral commissions (a share of the selling broker's commission) | Recorded in the database; invoiced outside the site. |
| Buyer's Service Fee (3.5%) | Stripe Checkout on direct purchases. |
| Winning Bidder Premium (6%) | Stripe Checkout on auction settlement, from the frozen invoice. |
| Stays operators' commissions | Paid by the operator, outside the site (no guest money is ever taken). |

**Invoice numbers.** Auction invoices are numbered `RLI-YYYY-NNNNN` from a database sequence. A sequence can leave a gap when a close is rolled back, so the series may not be gap-free. Please say whether a gap-free series is required; if so it is planned for Phase 2.

---

## 5. For the solicitor

Please review these texts (the exact wording is in `docs/PHASE1_SPEC.md`, section 2.11, and on the terms page):

1. **Terms section 5 (hold deposits).** The hold period is shown on the listing and starts when the deposit is received. During it we do not offer the item to anyone else on the Platform, and we **ask** the dealer to hold it: the Platform cannot bind the dealer. Refunds are arranged by the concierge desk. The checkout line says: "Refundable hold deposit. Once it is received, we will not offer this item to anyone else on RequestLuxury for {n} days, and we ask the dealer to hold it for you. Credited against the price, or refunded if you do not proceed."
2. **Terms section 5 and 6 (VAT).** VAT is charged on the fee or premium only where a VAT line is shown; never on the asset price or hammer price.
3. **Terms section 6 (auction payment).** The invoice is issued when the auction closes; payment is due within 7 days of the invoice. What happens when a winner does not pay (the admin can cancel the result; no automatic penalty) should be stated.
4. **Terms section 7 (stays).** "For villas, chalets and cottages we act only as an introducer. We pass your enquiry to a suitable operator. The operator contracts with you, sets the price and takes all payments and deposits. The operator may pay us a commission." The stays enquiry covers one property and one stay only, takes no payment and offers no extras, to stay outside the package travel rules.
5. **Double payments.** A second payment for an item already sold is refunded by hand by the concierge desk; the buyer is contacted. Is a stated time limit for that refund needed?

---

## 6. Where to look when something goes wrong

- `/admin`: results awaiting payment and overdue, active holds (with overdue bank transfers), and payments needing attention (`double_sale_refund_required`). Use "Mark paid" for a result settled off-line (for example by bank transfer) and "Cancel result" for a lot that will not be paid. Cancelling also releases the winner's settlement reservation and closes an open payment page. "Mark paid" is refused for a lot whose reserve was not met, because no premium, VAT or invoice number was frozen for it; a sale below the reserve agreed with the seller is handled outside the auction ledger (cancel the result and record the sale with the accountant). Release a stuck reservation with "Release" under active holds.
- `/admin/emails`: every email the site sent, with its status.
- Stripe Dashboard: refunds, disputes and bank transfers.
- The full `/api/health` report (with the cron secret) and the `cron_runs` table: when the close-auctions job last succeeded. A run that could not send an email is recorded as not ok and the email is retried by the next run.
