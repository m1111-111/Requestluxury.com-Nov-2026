# RequestLuxury: Phase 1 specification (safety and money)

Branch `phase1-safety-money`, base commit `024567a` (original site `ac000cd` plus Vitest).
Written 23 Nov 2026 by the lead architect for four builders working in parallel (A Database, B Money, C Security, D Reliability/SEO/Stays).

Sources: the review findings and verifier verdicts (21 Nov 2026), "RequestLuxury - review and plan (21 Nov 2026)" (Phase 1 = problems 1-11 and 14-16) and "Stays, Experiences, Dining and Drinks plan (22 Nov 2026)" (section 3 and the separation rules in sections 7-8).

Labels used below: **VERIFIED** = read in this repository today; **INFERRED** = reasoned from the code or the framework; **UNKNOWN** = not checkable from here.

---

## 0. Ground rules for every builder

1. **Hard rules.** Never connect to, write to or deploy to the real Supabase project, Vercel, Stripe or Resend. No `git push`. No secrets in code or commits; do not read or print values from `.env*` files. Do not touch `blender/`. Plain British English in all user-facing text. No real person's name in code, copy or comments. No new npm dependencies (none are needed; Supabase returns the TOTP QR code as an SVG data URI).
2. **Edit only your own files** (section 3) plus new files you create inside your area. If you need a change in someone else's file, it is listed in their section; code against the contract in section 2 and do not stub their module in your source (use `vi.mock` in tests only).
3. **Smallest robust change.** Follow the existing patterns: `cleanText`/`isUuid`/`readJson` from `lib/validation.ts`, `NextResponse.json({ error }, { status })`, `export const runtime = 'nodejs'` and `dynamic = 'force-dynamic'` on API routes, security-definer SQL with `set search_path = ''`, existing CSS classes (`container-rl`, `display`, `btn btn-dark`, `btn btn-outline`, `input`, `card`, `chip`). Do not change the visual design except where a fix needs new UI.
4. **No schedule more often than every 15 minutes.** A per-minute cron previously exhausted a free database plan.
5. **Money and law.** Buyer-fee VAT is configurable and **off by default (rate 0)**: the company's VAT registration is not confirmed. No package-travel bundling: a stay enquiry is one subject, with no basket and no payment. Code never refunds, transfers or moves money on its own; refunds stay a manual Stripe Dashboard action by a person.
6. **Definition of done (each builder):** `npm run typecheck`, `npm run lint` and `npm test` pass; every new behaviour has the automatic test named in section 4; builder A additionally runs both database modes green:
   ```bash
   bash /c/Users/mario/tools/rl-phase1-dbtest.sh fresh   tests/sql/*.sql
   bash /c/Users/mario/tools/rl-phase1-dbtest.sh upgrade tests/sql/*.sql
   ```

### 0.1 Compatibility with the original site (read this before deploying)

- An `ac000cd` deployment against an **un-migrated** database is untouched: nothing in Phase 1 changes it.
- The Phase 1 code **requires** the Phase 1 migration (new columns are selected in `LISTING_COLUMNS`, new RPCs are called). `/api/health` reports a schema mismatch with HTTP 503 if the code is deployed first.
- The `ac000cd` code against a **migrated** database keeps its catalogue, listing pages, auctions, sign-in and Stripe webhook working, but these stop by design (the fixes require it): anonymous enquiry forms, WhatsApp clicks, deal-room unlocks and dealer applications (anonymous `create_lead`/`unlock_deal_room`/`submit_dealer_application` are revoked, problem 10), sponsor impression/click counting (direct inserts revoked), and the admin area until the admin completes MFA (problem 11; the old code has no MFA screen).
- Therefore the deploy order is: **apply `supabase/migrations/20261123000000_phase1.sql`, then promote the Phase 1 deployment straight away.** Builder D documents this in `docs/OPERATIONS-PHASE1.md` and `DEPLOYMENT_GUIDE.md`.

---

## 1. Problems: what is wrong, the fix, files, tests

Line numbers refer to `024567a` (same as `ac000cd` for these files). Owner letters in brackets.

### Problem 1. Auctions never close, no winner notice, no invoice

**Wrong.** Nothing closes a lot. `auction_state.ended` is only `auction_end_time <= now()` (`supabase/schema.sql:867`); there is no cron, no `vercel.json`, no close function. Settlement recomputes the amount from live state at payment time (`app/api/stripe/checkout/route.ts:206-218`), so deleting the winning bid (`schema.sql:185-186` cascade, `:1198` delete grant) lets the runner-up pay the deleted winner's price. No winner or admin email, no invoice document.

**Fix.**
- [A] New table `auction_results` (one row per closed lot, frozen at close: winner, paddle, hammer, premium, VAT, total, invoice number, payment due date). New column `listings.auction_closed_at`. Functions `close_auction` and `close_due_auctions` lock the lot (`for update`), pick the highest bid, decide the outcome (`sold`, `reserve_not_met`, `no_bids`, `void` for showcase lots), write the result and set `auction_closed_at`. Idempotent: a second call returns the existing result with `already_closed = true`. The bid trigger refuses bids once `auction_closed_at` is set. `auction_state` and `my_bids` expose the result. `my_invoice` returns an invoice to its winner or an admin. Revoke `delete` on `auction_bids` from `authenticated` (no admin tool deletes bids through the API; cancellations are a Phase 2 tool).
- [B] `GET|POST /api/cron/close-auctions` (Bearer `CRON_SECRET`): closes due lots, emails each winner once (invoice link and payment deadline), emails the winner of a reserve-not-met lot ("the concierge will contact you"), sends one admin summary per run, releases expired holds, prunes operational tables, records the run in `cron_runs`. `vercel.json` schedules it (section 2.6). Lazy close: `GET /api/bids` calls `close_auction` when `state.ended && !state.closed`, so a lot closes as soon as anyone looks at it, and settlement calls it before charging. Settlement charges the frozen `auction_results.total_usd` (hammer + premium + VAT on premium), only for `auction_results.winner_id = auth.uid()` and `status = 'awaiting_payment'`. New page `/invoice/[number]`. Payment deadline `FEES.auctionPaymentDays = 7`.
- [C] `/account` and middleware changes in problem 5 and section 3.

**Files.** A: `supabase/schema.sql`, migration, `tests/sql/10_auctions.sql`, `types/index.ts`. B: `app/api/cron/close-auctions/route.ts` (new), `vercel.json` (new), `lib/auction-close.ts` (new), `lib/email-money.ts` (new), `lib/money.ts` (new), `app/api/bids/route.ts`, `app/api/stripe/checkout/route.ts`, `app/(site)/invoice/[number]/page.tsx` (new), `components/listing/AuctionBox.tsx`, `lib/constants.ts`.

**Tests.** `tests/sql/10_auctions.sql`: (a) a lot with bids above reserve closes as `sold`, `status = 'awaiting_payment'`, invoice number matches `^RLI-[0-9]{4}-[0-9]{5}$`, `total_usd = hammer + premium + vat` with the rounding in 2.3; (b) below reserve gives `reserve_not_met` and no invoice number; (c) no bids gives `no_bids`; (d) a showcase lot gives `void`; (e) calling `close_auction` twice returns `already_closed = true` and creates no second row or invoice number; (f) a bid inserted after close raises "This auction has closed"; (g) deleting the winning bid row as `postgres` after close does not change `auction_results`; (h) `authenticated` cannot `delete` from `auction_bids`; (i) `close_due_auctions` skips lots whose end time is in the future; (j) `my_invoice` returns the invoice to the winner and `null` to another user and to `anon`. `tests/unit/money-cron.test.ts`: `isCronAuthorised` rejects a missing secret, a wrong token and a missing header, accepts the exact Bearer token; `runCloseAuctions` (with injected fakes) sends one winner email per `sold` result, none for `void`/`no_bids`, marks `winner_notified_at` only after a successful send, and retries unsent results on the next run. `tests/unit/money.test.ts`: `auctionInvoiceAmounts` matches the SQL rounding for 3 fixed cases.

### Problem 2. A one-off item or a hold deposit can be paid twice (double-sell)

**Wrong.** Checkout reads the listing and opens a Stripe session with no reservation (`checkout/route.ts:176-185, 195-205, 278-294`); the webhook archives only after payment (`webhook/route.ts:78-85`). Two buyers can both pay. A winner can also open several settlement sessions.

**Fix.**
- [A] Table `listing_holds` with a partial unique index "one active hold per listing" and a partial unique index "one converted direct sale per listing" (a hard database guarantee). Functions `reserve_listing`, `attach_hold_session`, `release_listing_hold`, `settle_listing_hold`, `release_expired_holds`, `listing_availability`.
- [B] Checkout, for `direct_buy`, `hold_deposit` and `auction_settlement`: after registering the lead and computing amounts, call `reserve_listing`. On `PT409` answer 409 "This item is reserved by another buyer until {time}. Our concierge can tell you if it becomes available." with `reserved_until`; on `PT410` answer 410 "This item has been sold." If the same buyer already holds it with an open Stripe session, retrieve that session and return its `url` with `resumed: true`; if that session is no longer open, release the hold and reserve again. Create the session with `expires_at = now + 31 minutes` and `metadata.hold_id`; then `attach_hold_session`. If session creation fails, `release_listing_hold` and fall back to the existing "concierge will email you" response. The webhook calls `settle_listing_hold` (problem 3 order); when it returns `conflict = true` (money arrived for an item already sold), set `payments.needs_attention = 'double_sale_refund_required'` and email the admin `paymentConflictEmail`. Never refund automatically. When `settle_listing_hold` returns `hold_id = null` (a session opened before Phase 1), the webhook keeps the old behaviour for a paid direct buy or settlement (archive the listing with the service client, appending to `admin_notes`, never replacing it). `ContactCard.tsx` shows "Reserved until …" or "Sold" from `GET /api/stripe/availability` and disables the buy/deposit buttons.

**Files.** A: schema, migration, `tests/sql/20_payments_holds.sql`, types. B: `app/api/stripe/checkout/route.ts`, `app/api/stripe/webhook/route.ts`, `app/api/stripe/availability/route.ts` (new), `components/listing/ContactCard.tsx`, `lib/stripe-webhook.ts` (new), `lib/email-money.ts`.

**Tests.** `tests/sql/20_payments_holds.sql`: (a) two `reserve_listing` calls by different emails: second raises SQLSTATE `PT409`; (b) same email and kind returns the existing `hold_id` with `existing = true`; (c) an expired active hold is released and a new buyer can reserve; (d) `settle_listing_hold(session,'paid')` on a direct buy converts the hold and archives the listing, and appends to (does not replace) `admin_notes`; (e) a second paid settlement for the same listing returns `conflict = true` and leaves one converted hold; (f) `'expired'` and `'failed'` release the hold; (g) `'pending'` (bank transfer) extends the hold to at least now + 7 days; (h) `listing_availability` returns `available`/`reserved`/`sold` correctly and is callable by `anon`; (i) `reserve_listing` is not callable by `anon` or `authenticated`. `tests/unit/money-webhook.test.ts`: a `conflict` settlement sets `needs_attention` and sends exactly one admin email; checkout helper `holdErrorResponse` maps `PT409`→409 and `PT410`→410 with the British English messages above.

### Problem 3. Stripe webhook not idempotent; "paid" can go back to "pending"

**Wrong.** `recordSession` upserts on `stripe_session_id` with whatever status the event implies (`webhook/route.ts:46-104`), so a late or repeated `checkout.session.completed` (unpaid) after `async_payment_succeeded` writes `pending` over `paid`; side effects and emails repeat on every redelivery (`:78-103`); update errors of the side effects are ignored; `admin_notes` is overwritten (`:81-84`).

**Fix.**
- [A] Table `stripe_events` and functions `stripe_event_begin`/`stripe_event_finish` (claim with a 5-minute lease). Function `payment_status_allowed(from, to)` and trigger `payments_status_guard` (BEFORE UPDATE OF status) that keeps the old status when a transition is not allowed. Function `record_payment` that inserts or updates by session id under a row lock and returns `previous_status`, `status`, `changed`. New columns `payments.needs_attention`, `payments.hold_id`.
- [B] Webhook order: verify signature → service client (503 if missing, as today) → `stripe_event_begin` (false → `200 {received:true, duplicate:true}`) → handle → `stripe_event_finish(id, true)` → 200; on any error `stripe_event_finish(id, false, message)` → 500 so Stripe retries. Handling uses `record_payment`; side effects (hold settlement, plan tier, lead status, emails) run **only when `changed` is true**. Errors from side-effect writes are thrown, not ignored. `charge.refunded` goes through the same transition rule.

**Allowed transitions** (identical in SQL `payment_status_allowed` and TS `canTransitionPayment`): same→same; `pending`→`paid`|`failed`|`expired`; `failed`→`paid`; `expired`→`paid`; `paid`→`refunded`; nothing else (`refunded` is final; nothing returns to `pending`).

**Files.** A: schema, migration, `tests/sql/20_payments_holds.sql`. B: `app/api/stripe/webhook/route.ts`, `lib/stripe-webhook.ts`, `lib/money.ts`.

**Tests.** SQL: (a) `record_payment` pending then paid: `changed = true`; then pending again: `changed = false`, status stays `paid`; (b) direct `update payments set status='pending'` on a paid row leaves `paid` (trigger); (c) paid→refunded allowed, refunded→paid refused; (d) `stripe_event_begin` returns true once, false on the second call, true again after `stripe_event_finish(id, false)`; (e) `anon`/`authenticated` cannot call any of these. Unit `tests/unit/money-webhook.test.ts`: with injected fakes, a duplicate event performs no writes and no emails; a `completed (unpaid)` after `paid` sends no email; a handler failure calls `stripe_event_finish(id,false,…)` and returns 500. `tests/unit/money.test.ts`: `canTransitionPayment` truth table equals the list above.

### Problem 4. A dealer edit freezes or withdraws a live auction

**Wrong.** `listings_guard` (`schema.sql:461-479`) sets every non-privileged edit to `pending_review` (which stops bidding, `:536-538`, and hides the lot from `auction_state`, `:882`, blocking the winner's settlement), and allows `archived` at any time, even after bids or after the hammer.

**Fix [A].** In `listings_guard`, for a non-privileged UPDATE where `old.is_auction and old.moderation_status = 'approved' and (old.bid_count > 0 or old.auction_closed_at is not null or old.auction_end_time <= now())`: raise `'This auction is live or closed and can no longer be edited. Please contact the concierge desk.'` using errcode `42501`. This covers withdrawal (archive) too. Also protect the new columns: non-privileged INSERT sets `auction_closed_at := null`; non-privileged UPDATE keeps `new.auction_closed_at := old.auction_closed_at`. Everything else in the guard is unchanged (edits to other listings still return to moderation).
[C] `lib/listing-form.ts` error mapping: show that message unchanged when the database raises it.

**Tests.** `tests/sql/30_listing_guard.sql`: as the owning dealer (`authenticated`, aal1): (a) editing the description of an approved auction with a bid raises; (b) archiving it raises; (c) same for an ended auction with no bids; (d) editing an approved non-auction listing still works and returns it to `pending_review`; (e) a dealer cannot set `auction_closed_at`; (f) an admin (aal2) can still edit.

### Problem 5. My Account shows "Won" when the reserve was not met

**Wrong.** `app/(site)/account/page.tsx:126` shows `i_am_highest ? (ended ? 'Won' : 'Leading') : 'Outbid'`; `my_bids()` (`schema.sql:886-900`) returns no reserve or result fields.

**Fix.** [A] `my_bids()` keeps its existing fields and adds `has_reserve`, `reserve_met`, `ended`, `closed`, `status`, `invoice_number`, `payment_status`, `payment_due_at` (section 2.2.12). [C] The account page renders `status` through `bidStatusLabel`: `leading` "Leading" (green), `outbid` "Outbid" (red), `won` "Won: payment due {date}" with a link "View invoice" to `/invoice/{invoice_number}` (green), `won` with `payment_status = 'paid'` "Won: paid" (green), `reserve_not_met` "Reserve not met" (neutral) with "Our concierge will contact you", `lost` "Not won" (neutral). The client's own clock is no longer used to decide the label.

**Tests.** SQL `10_auctions.sql`: `my_bids()` for the highest bidder of a reserve-not-met closed lot returns `status = 'reserve_not_met'`, never `won`; for a sold lot `won` with the invoice number; for another bidder `lost`; before the end `leading`/`outbid`. Unit `tests/unit/security-account-bid-status.test.ts`: every `MyBidStatus` maps to the labels above; `reserve_not_met` never maps to a label containing "Won".

### Problem 6. Bids accepted on fictional showcase lots

**Wrong.** `auction_bids_before_insert` (`schema.sql:534-545`) checks approval, auction mode and end time but not `is_showcase`; the seed's showcase auctions are approved and live.

**Fix.** [A] In the trigger, after the `for update` read: `if v_listing.is_showcase then raise exception 'Showcase lots are illustrative and do not accept bids' using errcode = '22023'; end if;`. [B] `AuctionBox.tsx` shows "Showcase lot: illustrative only, bidding is closed" instead of the bid form when `state.is_showcase`; `app/api/bids/route.ts` adds `showcase` and `too many requests` to the list of bidder-facing messages. [A] `seed.sql` on re-run deletes bids and results on showcase lots and resets their counters (demo data only; the migration does **not** delete any bid).

**Tests.** SQL `10_auctions.sql`: a verified buyer's bid on a showcase auction raises the showcase message; on an otherwise identical non-showcase lot it succeeds.

### Problem 7. Hold deposits reserve nothing

**Wrong.** Paying a hold deposit only records a payment and resets the lead to `new` (`webhook/route.ts:89-91`); nothing stops another buyer, and there is no hold period, although the terms promise "reserve the asset for the period stated on the listing" (`app/(site)/terms/page.tsx:52`) and nothing states a period.

**Fix.** [A] New column `listings.hold_period_days int not null default 7 check (between 1 and 60)`, granted to the public column list. `settle_listing_hold(..., 'paid')` on a `hold_deposit` keeps the hold `active` with `expires_at = now() + hold_period_days` and sets `deposit_paid_at`; while active, `reserve_listing` refuses other buyers (problem 2). [B] Checkout line description: "Refundable hold deposit. Holds the item for you for {n} days. Credited against the price, or refunded if you do not proceed." `ContactCard.tsx` shows "Hold period: {n} days" and "Reserved until {date}" when held. Terms section 5: replace "for the period stated on the listing" wording only to say the period is shown on the listing and starts when the deposit is received; refunds are handled by the concierge desk (flag for solicitor review in `docs/MONEY-PHASE1.md`). [C] `ListingEditor.tsx` adds a "Hold period (days)" number input shown with the deposit field; `lib/listing-form.ts` parses it (integer 1-60, default 7; message "Enter a hold period between 1 and 60 days.").

**Tests.** SQL `20_payments_holds.sql` (g) above plus: after a paid hold deposit, another buyer's `reserve_listing` raises `PT409`; once `expires_at` is in the past (set it as `postgres` in the test), `release_expired_holds()` releases it and `listing_availability` returns `available`. Unit `tests/unit/security-listing-form.test.ts` [C]: hold period parsing (missing → 7, 0 and 61 rejected, 14 accepted).

### Problem 8. No VAT on buyer fees (configurable, default 0)

**Wrong.** `FEES` has only `buyerServiceFeeRate 0.035` and `auctionPremiumRate 0.06` (`lib/constants.ts:147-165`); checkout adds fee lines with no VAT (`checkout/route.ts:195-218, 275-276`).

**Fix [B].** `BUYER_FEE_VAT_RATE` (decimal, e.g. `0.2`) and `COMPANY_VAT_NUMBER`. `buyerFeeVatRate()` returns the parsed rate **only when `COMPANY_VAT_NUMBER` is also set**, otherwise 0 (a VAT invoice must show a VAT number); invalid values give 0 and one `console.warn`. VAT applies to the Buyer's Service Fee and the Winning Bidder Premium only, never to the item price or hammer price. When the rate is above 0: an extra Stripe line "VAT on Buyer's Service Fee (20%)" or "VAT on Winning Bidder Premium (20%)", the invoice page shows the VAT line and the VAT number; when 0 there is no VAT line and no VAT wording at all. With Stripe Connect, `application_fee_amount = feeMinor + vatMinor` (the platform owes the VAT). The rate used is frozen into `auction_results.vat_rate` at close. `docs/MONEY-PHASE1.md` has a section "For the accountant" (default off, where VAT is applied, the questions: VAT registration timing, whether the auctioneer's or margin scheme applies, place of supply for overseas buyers, VAT on agency commission).

**Tests.** `tests/unit/money.test.ts`: `parseVatRate` (undefined, '', 'abc', '-0.1', '0.26' → 0; '0.2' → 0.2); `buyerFeeVatRate` is 0 when the VAT number is missing even if the rate is set; `directBuyAmounts(100000, 0.035, 0)` gives no VAT, `(100000, 0.035, 0.2)` gives fee 3500.00 and VAT 700.00; application fee includes VAT.

### Problem 9. Open redirect in `safeNextPath`

**Wrong.** `lib/auth.ts:43-46` accepts `"/\t/evil.com"` (browsers strip the tab and read `//evil.com`). Used at `app/(site)/sign-in/page.tsx:19` and `app/auth/callback/route.ts:13`. Confirmed on the live site by the reviewer.

**Fix [C].** Reject when the value is empty, longer than 512 characters, contains any ASCII control character or whitespace (`/[\u0000- \u007F]/`), contains a backslash, does not start with `/`, or starts with `//`. Then `const url = new URL(value, 'https://rl.invalid')`; reject unless `url.origin === 'https://rl.invalid'`; return `url.pathname + url.search + url.hash`. Also reject paths that start with `/api/` or `/auth/` (no reason to land there after sign-in).

**Tests.** `tests/unit/security-next-path.test.ts`: fallback for `'/\t/evil.com'`, `'/\n/evil.com'`, `'/\r/evil.com'`, `' /x'`, `'//evil.com'`, `'/\\evil.com'`, `'\\\\evil.com'`, `'https://evil.com'`, `'javascript:alert(1)'`, `'/api/health'`, `null`, `''`; accepts `'/account'`, `'/listing/abc?x=1#top'`, `'/admin'`, `'/%2F%2Fevil.com'` (stays a same-site path).

### Problem 10. Anonymous direct database writes bypass the app's rate limits

**Wrong.** `anon` may insert into `leads` (`schema.sql:1095-1098, 1201-1202`) and `sponsor_events` (`:1140-1143, 1215`) and execute `create_lead`, `unlock_deal_room`, `submit_dealer_application` (`:1234-1236`) with the published anon key; `create_lead` returns dealer WhatsApp numbers to anyone (`:692-698`). The only limiter is an in-memory `Map` per serverless instance (`lib/rate-limit.ts:6-25`), so even the site's own routes (and their branded emails to any address, `app/api/leads/route.ts:45-60`) are effectively unlimited on Vercel.

**Fix.**
- [A] Table `rate_limits` and function `rate_limit_hit` (service only). Revoke `insert` on `leads` and `sponsor_events` from `anon` and `authenticated`; drop policies `leads_public_insert` and `sponsor_events_public_insert`. Revoke execute on `create_lead`, `unlock_deal_room`, `submit_dealer_application` from `anon` (keep `authenticated` and `service_role`). Inside those three functions and in the bid trigger, when `public.request_role() = 'authenticated'`, apply a per-user database limit (create_lead 30 per hour per user; submit_dealer_application 3 per day per user; bids 30 per minute per user), raising `'Too many requests. Please wait a moment and try again.'` with errcode `PT429` (PostgREST turns `PTxyz` into HTTP xyz).
- [C] `lib/rate-limit.ts` gains `checkRateLimit` (persistent, database-backed through `rate_limit_hit` with the service client; bucket keys are SHA-256 hashed so no raw IP or email is stored; falls back to the in-memory limiter, logging once, when the service key is missing or the call fails). `lib/supabase/actor.ts` `getWriteClient()` returns the signed-in member's session client, or the service client for anonymous visitors. All public write routes switch to both: `/api/leads`, `/api/deal-room`, `/api/dealers/apply`, `/api/sponsor-events`, `/api/sponsor/click`. Sponsor events are inserted with the service client and counted at most once per IP per sponsor per event type per 30 minutes. The leads route sends the buyer confirmation email at most 3 times per address per 24 hours (the lead is still registered and the admin still notified).
- [B] `/api/stripe/checkout`, `/api/bids`, `/api/bids/verification` switch to `checkRateLimit`; checkout registers its lead with `getWriteClient()`.
- [D] `/api/stays/enquiry` uses the same helpers.

**Limits (key → max per window):** leads `leads:ip:{ip}` 10/60 s and `leads-hour:ip:{ip}` 30/3600 s; WhatsApp clicks additionally `wa:ip:{ip}` 10/3600 s; confirmation email `confirm:email:{email}` 3/86400 s; deal room `dealroom:ip:{ip}` 8/60 s and 30/3600 s; dealer application `apply:ip:{ip}` 4/600 s; sponsor impression `imp:ip:{ip}` 60/60 s plus `imp:{sponsorId}:ip:{ip}` 1/1800 s; sponsor click `click:ip:{ip}` 30/60 s plus `click:{sponsorId}:ip:{ip}` 1/1800 s; checkout `checkout:ip:{ip}` 8/60 s; bids `bids:ip:{ip}` 20/60 s; verification `verify:ip:{ip}` 4/60 s; stays `stays:ip:{ip}` 5/60 s and 20/3600 s.

**Tests.** `tests/sql/40_public_writes.sql`: as `anon`: direct insert into `leads` fails; into `sponsor_events` fails; `create_lead`, `unlock_deal_room`, `submit_dealer_application`, `rate_limit_hit` fail with permission denied; as `service_role`: `create_lead` works and returns a reference; `rate_limit_hit('t', 2, 60)` returns true, true, false; as `authenticated`: the 31st `create_lead` within an hour raises `PT429`. `tests/unit/security-rate-limit.test.ts`: `checkRateLimit` calls `rate_limit_hit` with a hashed bucket (no raw IP in the argument), returns its boolean, falls back to memory when the service client is null or the RPC errors; `/api/leads` returns 400 for `lead_type: 'stay_enquiry'`.

### Problem 11. Admin is single-factor with no audit log

**Wrong.** Admin is whoever confirms `concierge@requestluxury.com` (`schema.sql:22-26, 343-385`); `is_admin()` (`:303-309`), middleware (`middleware.ts:78-83`) and `requireAdmin` (`lib/auth.ts:35-40`) check the role only: password alone gives full control. There is no audit table.

**Fix.**
- [A] `public.request_aal()` and `is_admin()` now also requires the JWT claim `aal = 'aal2'` (Supabase Auth MFA, TOTP). This applies everywhere `is_admin()` is used (RLS, RPCs, guards), so the database refuses admin powers to a password-only session even if the app is bypassed. Table `audit_log` (append-only: no update/delete grants, admin read only), trigger function `audit_row_change` on `profiles` (role/verification changes only), `dealers`, `listings`, `leads`, `referral_deals`, `sponsors` (when a signed-in user makes the change and it is not an internal bid write), and on `payments` and `auction_results` (always; actor `system` when no user). Function `log_admin_action` for app-level events. `admin_overview` adds counters (2.2.20).
- [C] `adminAccessDecision` drives middleware and `requireAdmin`: no user → sign-in; role not admin → sign-in with `reason=admin`; admin at aal1 → `/admin-mfa?next=…`; admin at aal2 → allow. New page `/admin-mfa` (outside `app/admin/` so the admin layout does not loop) with `components/admin/MfaPanel.tsx`: enrol a TOTP factor (QR code from `supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'RequestLuxury admin' })`, the secret shown as text for manual entry), or challenge and verify an existing factor (`supabase.auth.mfa.challengeAndVerify`); remove stale unverified factors before enrolling; on success log `admin.mfa_verified` and go to `next`. New pages `/admin/audit` (latest 200 rows) and `/admin/emails` (latest 200 `email_log` rows), linked from `AdminNav`. `lib/audit.ts` `logAdminAction` is called by admin server actions that do not change a table row (for example "certificate email sent" in `forwardLead`, bulk import summary).
- [D] Documents MFA setup and recovery (an admin who loses the authenticator: Mario removes the factor in the Supabase dashboard, Auth, Users; then enrols again).

**Tests.** `tests/sql/50_admin_mfa_audit.sql`: (a) admin with claims `aal1`: `is_admin()` false, cannot read `leads`, `admin_overview()` returns null; (b) with `aal2`: true and can; (c) admin aal2 approving a dealer writes one `audit_log` row (`action = 'dealers.update'`, `details.changed` contains `status`); (d) a non-admin `authenticated` user cannot select, insert, update or delete `audit_log`; (e) admin aal2 cannot update or delete `audit_log`; (f) `log_admin_action` by a non-admin raises `42501`; (g) a bid (internal write) does not create a `listings.update` audit row; (h) a `record_payment` status change writes a `payments.update` row with actor role `system`. `tests/unit/security-mfa.test.ts`: `adminAccessDecision` for all combinations.

### Problem 14. Google can index the preview, including fictional listings marked InStock

**Wrong.** `app/robots.ts:4-15` allows everything; no page-level noindex; the sitemap includes showcase listings (`lib/data.ts:178-189`); the listing page emits Product/Offer `InStock` with a price for showcase lots (`app/(site)/listing/[slug]/page.tsx:69-88`).

**Fix [D].** `NEXT_PUBLIC_ALLOW_INDEXING` (exactly `true` to allow; anything else, including unset, blocks). Blocked: `robots.ts` returns `User-agent: * / Disallow: /` with no sitemap line; the root layout metadata sets `robots: { index: false, follow: false, googleBot: { index: false, follow: false } }`; `sitemap.ts` returns only `/`. Allowed: current robots rules plus `/invoice`, `/admin-mfa` disallowed; sitemap excludes showcase listings (`getSitemapListings` filters `is_showcase = false`). Always: listing pages for showcase lots set `robots: { index: false, follow: true }`; `listingStructuredData` returns `null` for showcase lots (no Product, no Offer) and only emits an Offer with `InStock` for non-showcase, non-auction listings with a public price. [C] `next.config.mjs` adds `X-Robots-Tag: noindex, nofollow` to every response when indexing is blocked (belt and braces, covers non-HTML).

**Tests.** `tests/unit/reliability-seo.test.ts`: `isIndexingAllowed` true only for `'true'`; `robotsConfig(false)` disallows `/` and has no sitemap; `robotsConfig(true)` disallows `/admin`, `/invoice`; `listingStructuredData` is `null` for a showcase listing, has no `offers` for an auction or price-on-request listing, and has `InStock` for a normal direct-buy listing.

### Problem 15. When the database is paused or failing, the site shows an empty shop and normal "not found" pages

**Wrong.** Every reader in `lib/data.ts` turns a query error into an empty list or `null` (`:84-88, 103-104, 119-120, 134-135, 147-148, 159-160, 187-188, 195-198`), so the home page shows no listings, real listings answer 404 through `notFound()`, and ISR caches that state. Nobody is told.

**Fix [D].**
- `DataUnavailableError` (with `digest = 'RL_DATA_UNAVAILABLE'`). The critical readers **throw** it on a query error: `getListings`, `getFeaturedListings`, `getLiveAuctions`, `getClosedAuctions`, `getListingBySlug`, `getListingsByIds`, `getSitemapListings`, `getVerticalCounts`. Optional readers keep returning empty and log: `getRelatedListings`, `getSponsorFor`, `getSponsorReport`. A missing Supabase configuration (client `null`) keeps today's empty behaviour for local development, and `/api/health` reports it as `not_configured` with 503.
- Effect (INFERRED from Next.js 15.5 source, `app-render.js`): during ISR revalidation a thrown error keeps the last good page in the cache; on a dynamic render the error boundary renders and the response status is 500. **Next.js App Router cannot send 503 from a page**; 503 with `Retry-After: 120` is sent by every route handler that depends on data (`/api/health`, `/api/listings`, `/api/stays/enquiry`, `/api/leads` when the database call fails with a connection error). `app/error.tsx` and `app/global-error.tsx` show, when `error.digest` starts with `RL_DATA_UNAVAILABLE`: heading "Temporarily unavailable", text "Our listings are briefly unavailable while we restore a connection. Nothing has been lost. Please try again in a few minutes, or email the concierge desk." and a "Try again" button. `generateStaticParams` on the listing page catches the error and returns `[]` (pages are then built on demand) so a deploy is not blocked; the home page still fails loudly at build if the database is down at build time, by design.
- Alert: `notifyOutage(scope, detail)` emails `ALERT_EMAIL` (default `ADMIN_EMAIL`, then the concierge address) at most once per 15 minutes per server instance, never throws, and is called when a `DataUnavailableError` is created. The reliable alert is the external monitor on `/api/health` every 15 minutes (documented).

**Tests.** `tests/unit/reliability-data.test.ts` (mock `@/lib/supabase/public`): a query error makes `getListings` and `getListingBySlug` reject with `DataUnavailableError` whose `digest` is `RL_DATA_UNAVAILABLE`; a real "no row" returns `null` (so `notFound()` is only for real absence); `getSponsorFor` returns `null` on error; `notifyOutage` sends one email for two calls within 15 minutes.

### Problem 16. No health check and no record of emails sent; no backups note

**Wrong.** No health endpoint; `sendEmail` is fire-and-forget and, without Resend, prints the whole message, including buyers' names, emails, phones and messages, to the server log (`lib/email.ts:34-41`); nothing is stored. No backup or restore notes.

**Fix.**
- [A] Tables `email_log` and `cron_runs`; functions `health_check()` (anon) and `app_schema_version()`; `prune_operational_data()`.
- [D] `GET /api/health`: `Cache-Control: no-store`; runs `health_check` with the public (anon) client (the same path the shop uses) with a 3-second timeout, plus configuration flags; 200 when the database answers and the schema version matches `EXPECTED_SCHEMA_VERSION`, otherwise 503. Body in 2.4. Never prints secrets or counts. `sendEmail` writes one `email_log` row per message (template, recipient, subject, status, provider id, error, related object), best effort with the service client, never throwing; the console fallback prints only template, recipient and subject. `docs/OPERATIONS-PHASE1.md`: deploy order, env vars, cron and the external 15-minute caller, health monitor, reading `email_log`, `audit_log`, `cron_runs` and `payments.needs_attention`, what to do if the database pauses, MFA recovery, and backups (Supabase daily backups and their retention on the chosen plan: UNKNOWN until Mario checks the plan; a weekly `pg_dump` taken from the home server with the connection string kept outside the repository; a monthly restore drill into the private local Supabase; Cloudinary media are not in the database backup).

**Tests.** `tests/sql/60_ops.sql`: `health_check()` callable by `anon`, returns `ok = true` and `schema_version = '20261123000000'`; `anon`/`authenticated` cannot select or insert `email_log` or `cron_runs`; admin aal2 can select `email_log`; `prune_operational_data()` deletes `rate_limits` older than 2 days and keeps recent ones. `tests/unit/reliability-health.test.ts`: `buildHealthReport` gives 200/`ok` when all is well, 503/`down` on database error, timeout, not configured or schema mismatch, `degraded` (200) when the last successful cron run is older than 26 hours. `tests/unit/reliability-email.test.ts`: without `RESEND_API_KEY`, the console output contains the subject but not the body text; a log row with status `logged_only` is attempted; a failing log insert does not make `sendEmail` throw.

### New feature. "Villas, chalets and cottages" enquiry page (Stays)

**Rules (from the 22 Nov plan, sections 3, 7, 8).** Enquiry only: no instant booking, no price taken, no basket. One subject per enquiry: one property type, one destination, one date range, one party. Accommodation only: no lift passes, ski hire, transfers, flights, cars, yachts or other extras in the same enquiry. The operator signs the contract with the guest and takes all payment and damage deposits; we never hold guest money. Disclose that we may receive a commission. Nothing on the page may look like a checkout.

**Fix.**
- [A] Add `stay_enquiry` to the `leads.lead_type` check. In `leads_before_insert`, for `stay_enquiry`: `listing_id` must be null; metadata keys must be a subset of `stay_type, destination, arrival, departure, adults, children, budget_gbp_per_week, flexible_dates, source`; `stay_type` must be `villa`, `chalet` or `cottage`; `destination` must be 2-120 characters; otherwise raise `'A stay enquiry covers one property and one stay only'` (errcode `22023`). `types/index.ts`: add `'stay_enquiry'` to `LeadType`.
- [B] `lib/constants.ts`: `LEAD_TYPE_LABELS.stay_enquiry = 'Stay enquiry'` (B owns the file; one line).
- [C] `/api/leads` refuses `stay_enquiry` with 400 "Please use the stays enquiry form."
- [D] Page `app/(site)/stays/page.tsx` (route `/stays`, title "Villas, chalets and cottages", canonical `/stays`, in the sitemap when indexing is allowed, footer link "Villas, chalets and cottages"). Layout uses existing classes and the existing `LeadForm` (new optional prop `endpoint`, default `/api/leads`). Content: a short introduction in plain words; three short paragraphs (villas, chalets, cottages) with no stock slogans; a "How a stay enquiry works" plain list (not a 01/02/03 strip): you tell us the one stay you want; we pass it to an operator we have chosen; the operator confirms availability, sends its own terms and takes payment directly; we may receive a commission from the operator, at no extra cost to you. A notice box above the form: "This is an enquiry, not a booking. Nothing is reserved until the operator confirms it in writing. RequestLuxury does not take payment for stays." Form fields: stay type (select: Villa, Chalet, Cottage; required), destination (text, required), arrival and departure (date, required), adults (number, required), children (number), budget per week in GBP (number, optional), flexible dates (checkbox), message (optional), name, email, phone (the LeadForm defaults). Route `POST /api/stays/enquiry` validates with `parseStayEnquiry`, applies the stays rate limits, registers with `submitLead(input, (await getWriteClient())?.client)`, sends the admin notification and the buyer confirmation (which repeats the "enquiry, not a booking" notice) and returns the same JSON as `/api/leads`.

**Tests.** `tests/unit/reliability-stays.test.ts`: `parseStayEnquiry` accepts a valid chalet enquiry; rejects a missing or unknown stay type; a past arrival; departure not after arrival; more than 60 nights; arrival more than 2 years ahead; 0 adults or more than 30; a negative budget; any extra metadata key (for example `flight`, `car_hire`, `ski_pass`, `transfer`, `yacht`, `amount`, `payment`); returns metadata with exactly the whitelisted keys and `lead_type 'stay_enquiry'`, `listingId null`. SQL `tests/sql/60_ops.sql`: a `stay_enquiry` lead with an extra metadata key or a `listing_id` is refused; a valid one is accepted with `lead_fee_tier_gbp = 0`.

---

## 2. Contracts (exact names; builders code against these)

### 2.1 Migration and schema

- Migration file: **`supabase/migrations/20261123000000_phase1.sql`**. It must upgrade an `ac000cd` database (schema and seed) and be **idempotent** (running it twice is a no-op): `create table if not exists`, `alter table ... add column if not exists`, `create or replace function`, `drop trigger/policy if exists` then create, `drop constraint if exists` then add, `create index if not exists`, `create sequence if not exists`.
- **`supabase/schema.sql` must also contain the final state** for fresh installs, and must stay re-runnable on an existing database (so it also carries the `add column if not exists` / constraint replacement statements). Builder A chooses the layout (edit in place plus a "Phase 1 converge" block is recommended). Equality is proven by running every `tests/sql/*.sql` file green in both `fresh` and `upgrade` modes.
- Privileges: Supabase grants new tables and functions to `anon` and `authenticated` by default. Therefore both files end with the **complete** privilege block (section 6 of `schema.sql`), extended for the new objects: `revoke all` on every table (old and new) from `anon, authenticated`; `grant all` on every table to `service_role` (except `audit_log`: `select, insert` only); the column and table grants listed below; `revoke execute on all functions in schema public from public, anon, authenticated`; then every function grant (old and new) explicitly. RLS enabled on every new table.
- Version marker: `public.app_schema_version() returns text language sql immutable` returning `'20261123000000'`; execute: anon, authenticated, service_role.
- Error codes: `PT409` reserved by someone else, `PT410` sold or already settled, `PT429` too many requests, `42501` not allowed, `22023` invalid input. Messages are written for buyers in British English.
- The migration ends with `notify pgrst, 'reload schema';`. It does not delete or rewrite any existing row except: dropping two policies, replacing one check constraint, and back-filling nothing (new columns use defaults).

### 2.2 Database objects

All functions: `set search_path = ''`, schema-qualified names, `security definer` unless stated. "service" = `service_role` only.

**Tables**

2.2.1 `public.auction_results`
```
id               uuid primary key default gen_random_uuid()
listing_id       uuid unique references public.listings(id) on delete set null
listing_title    text not null                      -- snapshot
outcome          text not null check (outcome in ('sold','reserve_not_met','no_bids','void'))
status           text not null check (status in ('awaiting_payment','paid','reserve_not_met','no_bids','cancelled'))
winner_id        uuid references public.profiles(id) on delete set null
winner_email     text                               -- snapshot at close
winner_paddle    text
hammer_price_usd numeric(14,2) not null default 0
premium_rate     numeric(6,4)  not null default 0
premium_usd      numeric(14,2) not null default 0
vat_rate         numeric(6,4)  not null default 0
vat_usd          numeric(14,2) not null default 0
total_usd        numeric(14,2) not null default 0
invoice_number   text unique                        -- only for outcome 'sold'
payment_due_at   timestamptz
closed_at        timestamptz not null default now()
winner_notified_at timestamptz
admin_notified_at  timestamptz
paid_at          timestamptz
payment_id       uuid references public.payments(id) on delete set null
```
`void` → status `cancelled`; `no_bids` → `no_bids`; `reserve_not_met` → `reserve_not_met`; `sold` → `awaiting_payment`. Sequence `public.invoice_number_seq`; number `'RLI-' || to_char(now(),'YYYY') || '-' || lpad(nextval(...)::text, 5, '0')`. RLS: select for `winner_id = auth.uid() or is_admin()`. Grants: `select` to authenticated; nothing to anon.

2.2.2 `public.listing_holds`
```
id                uuid primary key default gen_random_uuid()
listing_id        uuid not null references public.listings(id) on delete cascade
kind              text not null check (kind in ('direct_buy','hold_deposit','auction_settlement'))
status            text not null default 'active' check (status in ('active','released','converted'))
buyer_email       text not null
buyer_id          uuid references public.profiles(id) on delete set null
stripe_session_id text unique
expires_at        timestamptz
deposit_paid_at   timestamptz
created_at        timestamptz not null default now()
released_at       timestamptz
converted_at      timestamptz
unique index listing_holds_one_active on (listing_id) where status = 'active'
unique index listing_holds_one_sale   on (listing_id) where status = 'converted' and kind in ('direct_buy','auction_settlement')
```
RLS on; admin select only; no anon/authenticated grants except `select` to authenticated (policy admin only).

2.2.3 `public.stripe_events`: `id text primary key, type text not null, claimed_at timestamptz, processed_at timestamptz, attempts int not null default 1, last_error text, created_at timestamptz not null default now()`. Service only (no policies for others).

2.2.4 `public.rate_limits`: `bucket text primary key check (char_length(bucket) <= 200), window_start timestamptz not null default now(), hits int not null default 0`. Service only.

2.2.5 `public.audit_log`
```
id          bigint generated always as identity primary key
created_at  timestamptz not null default now()
actor_id    uuid                 -- no foreign key: the record outlives the account
actor_email text
actor_role  text not null check (actor_role in ('admin','dealer','buyer','system'))
action      text not null check (action ~ '^[a-z0-9_.:-]{2,80}$')   -- e.g. 'dealers.update', 'admin.mfa_verified'
target_type text check (target_type is null or char_length(target_type) <= 60)
target_id   text check (target_id is null or char_length(target_id) <= 120)
details     jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192)
index on (created_at desc)
```
RLS: select for `is_admin()`. Grants: `select` to authenticated; `select, insert` to service_role; **no update or delete for any API role**. Rows are written by `audit_row_change` and `log_admin_action` only.

2.2.6 `public.email_log`
```
id           uuid primary key default gen_random_uuid()
created_at   timestamptz not null default now()
template     text not null check (char_length(template) <= 60)
to_email     text not null check (char_length(to_email) <= 1000)   -- comma-joined
subject      text not null check (char_length(subject) <= 300)
status       text not null check (status in ('sent','logged_only','failed','skipped'))
provider_id  text
error        text check (error is null or char_length(error) <= 1000)
related_type text check (related_type is null or char_length(related_type) <= 40)
related_id   text check (related_id is null or char_length(related_id) <= 120)
index on (created_at desc)
```
No body is stored. RLS: select for `is_admin()`. Grants: `select` to authenticated; all to service_role.

2.2.7 `public.cron_runs`: `id bigint identity primary key, job text not null check (char_length(job) <= 60), started_at timestamptz not null default now(), finished_at timestamptz, ok boolean, details jsonb not null default '{}'`. RLS: select for `is_admin()`; all to service_role.

**New columns**

2.2.8 `public.listings`: `hold_period_days int not null default 7 check (hold_period_days between 1 and 60)`; `auction_closed_at timestamptz`. Both **added to the public `select` column grant** for anon and authenticated (otherwise every listing query fails).
2.2.9 `public.payments`: `needs_attention text check (needs_attention is null or char_length(needs_attention) <= 120)`; `hold_id uuid references public.listing_holds(id) on delete set null`.
2.2.10 `public.leads.lead_type`: check constraint `leads_lead_type_check` replaced to add `'stay_enquiry'`.

**Functions**

| # | Signature | Returns | Execute |
|---|---|---|---|
| 2.2.11 | `request_aal()` (stable, invoker) | `text` (`'aal1'`, `'aal2'` or null, from `request.jwt.claims`) | anon, authenticated, service |
| | `is_admin()` (changed) | `boolean`: role admin **and** `request_aal() = 'aal2'` | anon, authenticated, service |
| 2.2.12 | `my_bids()` (changed) | `jsonb` array; each item keeps `listing_id, title, slug, image, current_highest_bid_usd, auction_end_time, my_highest_bid_usd, paddle, i_am_highest` and adds `has_reserve bool, reserve_met bool, ended bool, closed bool, status text ('leading','outbid','won','reserve_not_met','lost'), invoice_number text\|null (only for the winner of a sold lot), payment_status text\|null ('awaiting_payment','paid'), payment_due_at timestamptz\|null`. Status: before close from live data (ended but not yet closed is computed the same way as close would decide); after close from `auction_results` | authenticated, service |
| 2.2.13 | `auction_state(p_listing_id uuid)` (changed) | adds `closed bool, outcome text\|null, is_showcase bool, i_am_winner bool, invoice_number text\|null (winner only), settlement_status text\|null (winner only)` | anon, authenticated, service |
| 2.2.14 | `close_auction(p_listing_id uuid, p_premium_rate numeric, p_vat_rate numeric, p_payment_days int)` | `jsonb` ClosedLot (2.3) or null if the lot is not an auction or has not ended | service |
| | `close_due_auctions(p_premium_rate numeric, p_vat_rate numeric, p_payment_days int, p_limit int default 50)` | `jsonb` array of ClosedLot for lots closed by this call (`for update skip locked`, oldest end first) | service |
| 2.2.15 | `my_invoice(p_invoice_number text)` | `jsonb` Invoice (2.3) or null unless caller is the winner or admin | authenticated, service |
| 2.2.16 | `reserve_listing(p_listing_id uuid, p_kind text, p_buyer_email text, p_buyer_id uuid default null, p_minutes int default 36)` | `jsonb {hold_id uuid, expires_at timestamptz, existing bool, stripe_session_id text\|null}`; raises `PT409` (message includes the reserved-until time) or `PT410`; for `auction_settlement` requires an `auction_results` row with `status='awaiting_payment'` and `winner_id = p_buyer_id`, else `42501`; listing must be approved and `sale_mode` must match the kind (`22023`) | service |
| | `attach_hold_session(p_hold_id uuid, p_session_id text, p_expires_at timestamptz)` | `void` | service |
| | `release_listing_hold(p_hold_id uuid)` | `void` (active → released) | service |
| | `settle_listing_hold(p_session_id text, p_outcome text, p_pending_days int default 7)` | `jsonb {hold_id uuid\|null, listing_id uuid\|null, kind text\|null, status text\|null, conflict bool}`. `p_outcome` in `paid, pending, failed, expired`. Paid direct_buy/auction_settlement: convert, archive listing with internal write, append `admin_notes` line `Sold through Stripe checkout {session} on {date}.`, set `auction_results.status='paid', paid_at, payment_id`; if a converted sale already exists for the listing → no change, `conflict = true`. Paid hold_deposit: stays active, `expires_at = now() + hold_period_days`, `deposit_paid_at = now()`. Pending: `expires_at = greatest(expires_at, now() + p_pending_days)`. Failed/expired: release if active | service |
| | `release_expired_holds()` | `int` released count | service |
| | `listing_availability(p_listing_id uuid)` (stable) | `jsonb {status: 'available'\|'reserved'\|'sold', reserved_until timestamptz\|null}`; expired holds count as available; only approved listings (else `sold` for archived after a sale, null for anything else) | anon, authenticated, service |
| 2.2.17 | `payment_status_allowed(p_from text, p_to text)` (immutable, invoker) | `boolean` (rules in problem 3) | service |
| | `record_payment(p_session_id text, p_payment_intent_id text, p_kind text, p_listing_id uuid, p_dealer_id uuid, p_lead_reference text, p_buyer_email text, p_amount_total numeric, p_currency text, p_status text, p_metadata jsonb, p_hold_id uuid default null)` | `jsonb {payment_id uuid, previous_status text\|null, status text, changed bool}` | service |
| | trigger `payments_status_guard` BEFORE UPDATE OF status ON payments (function `payments_status_guard()`, invoker) | keeps `old.status` when not allowed | n/a |
| | `stripe_event_begin(p_event_id text, p_type text)` | `boolean` (true = process it now) | service |
| | `stripe_event_finish(p_event_id text, p_ok boolean, p_error text default null)` | `void` (ok: `processed_at = now()`; not ok: `claimed_at = null, last_error`) | service |
| 2.2.18 | `rate_limit_hit(p_bucket text, p_limit int, p_window_seconds int)` | `boolean` (true = allowed). Fixed window, single atomic `insert ... on conflict do update ... returning`. Validates `p_limit >= 1`, `p_window_seconds between 1 and 86400`, bucket ≤ 200 chars | service (called internally by the definer functions too) |
| 2.2.19 | `log_admin_action(p_action text, p_target_type text default null, p_target_id text default null, p_details jsonb default '{}')` | `void`; `42501` unless `is_admin()` | authenticated, service |
| | `audit_row_change()` trigger function | `trigger` | n/a |
| 2.2.20 | `admin_overview()` (changed) | adds `auctions_awaiting_payment, holds_active, payments_needing_attention, emails_failed_7d` | authenticated, service |
| 2.2.21 | `health_check()` (stable) | `jsonb {ok: true, schema_version text, db_time timestamptz, last_cron_success_at timestamptz\|null}` | anon, authenticated, service |
| | `app_schema_version()` | `text` | anon, authenticated, service |
| | `prune_operational_data()` | `jsonb {rate_limits int, stripe_events int, cron_runs int}`: rate_limits older than 2 days; processed stripe_events older than 180 days; cron_runs older than 90 days. Never touches `audit_log`, `email_log`, `payments`, `auction_results` | service |
| 2.2.22 | `create_lead`, `unlock_deal_room`, `submit_dealer_application` (changed) | same signatures and results; per-user `PT429` limit for `authenticated`; execute **revoked from anon** | authenticated, service |
| 2.2.23 | `auction_bids_before_insert()` (changed) | refuses showcase lots, closed lots (`auction_closed_at is not null`), per-user `PT429` | n/a |
| 2.2.24 | `listings_guard()` (changed) | problem 4 rule; protects `auction_closed_at` | n/a |
| 2.2.25 | `leads_before_insert()` (changed) | `stay_enquiry` rules | n/a |

**Policy and grant changes:** drop `leads_public_insert`, `sponsor_events_public_insert`; revoke `insert` on `leads`, `sponsor_events` from anon and authenticated; revoke `delete` on `auction_bids` from authenticated; listings select grant extended with `hold_period_days, auction_closed_at`.

### 2.3 Shared TypeScript types (`types/index.ts`, owner A)

```ts
export type LeadType = /* existing */ | 'stay_enquiry';
// Listing gains:
hold_period_days: number;
auction_closed_at: string | null;
// AuctionState gains:
closed: boolean; outcome: AuctionOutcome | null; is_showcase: boolean;
i_am_winner: boolean; invoice_number: string | null; settlement_status: AuctionResultStatus | null;

export type AuctionOutcome = 'sold' | 'reserve_not_met' | 'no_bids' | 'void';
export type AuctionResultStatus = 'awaiting_payment' | 'paid' | 'reserve_not_met' | 'no_bids' | 'cancelled';
export type MyBidStatus = 'leading' | 'outbid' | 'won' | 'reserve_not_met' | 'lost';
export interface MyBid {
  listing_id: string; title: string; slug: string; image: string | null;
  current_highest_bid_usd: number; auction_end_time: string | null; my_highest_bid_usd: number;
  paddle: string; i_am_highest: boolean; has_reserve: boolean; reserve_met: boolean;
  ended: boolean; closed: boolean; status: MyBidStatus; invoice_number: string | null;
  payment_status: 'awaiting_payment' | 'paid' | null; payment_due_at: string | null;
}
export interface ClosedLot {
  result_id: string; listing_id: string; slug: string; title: string; is_showcase: boolean;
  outcome: AuctionOutcome; status: AuctionResultStatus; already_closed: boolean;
  winner_id: string | null; winner_email: string | null; winner_name: string | null; winner_paddle: string | null;
  hammer_price_usd: number; premium_rate: number; premium_usd: number; vat_rate: number; vat_usd: number; total_usd: number;
  invoice_number: string | null; payment_due_at: string | null; closed_at: string;
}
export interface Invoice {
  invoice_number: string; issued_at: string; payment_due_at: string; status: AuctionResultStatus;
  listing: { id: string | null; title: string; slug: string | null };
  buyer: { name: string | null; email: string | null; paddle: string | null };
  hammer_price_usd: number; premium_rate: number; premium_usd: number;
  vat_rate: number; vat_usd: number; total_usd: number; paid_at: string | null;
}
export interface ListingAvailability { status: 'available' | 'reserved' | 'sold'; reserved_until: string | null; }
export interface PaymentRecordResult { payment_id: string; previous_status: PaymentStatus | null; status: PaymentStatus; changed: boolean; }
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'expired' | 'refunded';
export interface HoldSettlement { hold_id: string | null; listing_id: string | null; kind: string | null; status: string | null; conflict: boolean; }
```

**Rounding (SQL and TS must match):** `premium_usd = round(hammer * premium_rate, 2)`, `vat_usd = round(premium_usd * vat_rate, 2)`, `total_usd = hammer + premium_usd + vat_usd`. Direct buy: `fee = round(price * fee_rate, 2)`, `vat = round(fee * vat_rate, 2)`. TS rounding: `Math.round((n + Number.EPSILON) * 100) / 100` (all amounts are positive). Stripe minor units: each USD line converted separately with `usdToMinor`.

### 2.4 API routes

| Route | Owner | Method / auth | Body / query | Responses |
|---|---|---|---|---|
| `/api/cron/close-auctions` | B | GET and POST; header `Authorization: Bearer ${CRON_SECRET}` (constant-time compare) | none | 200 `{ok:true, closed, notified, released, pruned}`; 401 `{error:'Unauthorised.'}`; 503 `{error:'Cron is not configured.'}` (no secret or no service key) or `{error:'Database unavailable.'}`; always `no-store` |
| `/api/stripe/checkout` | B | POST, as today | as today | as today, plus 409 `{error, reserved_until}`, 410 `{error}`, 200 `{url, reference, resumed?: true}`, 429 on `PT429` |
| `/api/stripe/webhook` | B | POST, Stripe signature | raw | as today, plus 200 `{received:true, duplicate:true}` |
| `/api/stripe/availability` | B | GET, public | `?listing_id=uuid` | 200 `ListingAvailability` (`no-store`); 400 invalid id; 503 database unavailable |
| `/api/bids` | B | GET/POST as today | as today | state has the new fields; GET performs lazy close; 429 on `PT429` |
| `/api/bids/verification` | B | as today | as today | persistent limit |
| `/api/leads`, `/api/deal-room`, `/api/dealers/apply`, `/api/sponsor-events`, `/api/sponsor/click` | C | as today | as today | persistent limits; `stay_enquiry` refused by `/api/leads` with 400 |
| `/api/health` | D | GET, public | none | 200 or 503 with `Retry-After: 120` on 503; body `{status:'ok'\|'degraded'\|'down', time, checks:{database:{ok, latency_ms, error?: 'not_configured'\|'timeout'\|'query_failed'}, schema:{ok, expected, actual}, cron:{last_success_at, ok:boolean\|null}, config:{stripe:boolean, email:boolean, service_key:boolean, cron_secret:boolean, indexing_allowed:boolean, vat_enabled:boolean}}}` |
| `/api/stays/enquiry` | D | POST, public | `{lead_type:'stay_enquiry', name, email, phone?, message?, metadata:{stay_type, destination, arrival, departure, adults, children?, budget_gbp_per_week?, flexible_dates?, source:'stays'}, website?}` (honeypot `website`) | 200 `{receipt:{id, reference, protection_expires_at, lead_fee_tier_gbp:0, dealer_name:null, dealer_whatsapp:null}, whatsapp_url:null}`; 400 `{error}`; 429; 503 |

**Pages:** `/invoice/[number]` (B; `force-dynamic`, `robots noindex`, signed-in winner or admin, else `notFound()`; shows the frozen amounts, deadline, VAT line only when `vat_rate > 0` with `COMPANY_VAT_NUMBER`, "Pay now" button that posts `auction_settlement` to checkout while `status = 'awaiting_payment'`), `/admin-mfa` (C), `/admin/audit` and `/admin/emails` (C), `/stays` (D).

### 2.5 Environment variables (all added to `.env.example` by D, with one-line comments)

| Name | Used by | Meaning | Default |
|---|---|---|---|
| `CRON_SECRET` | B | Bearer token for `/api/cron/close-auctions`; random, at least 32 characters. Vercel sends it automatically to its own crons | unset → cron answers 503 |
| `BUYER_FEE_VAT_RATE` | B | VAT rate on the Buyer's Service Fee and Winning Bidder Premium, decimal 0-0.25 | `0` (off) |
| `COMPANY_VAT_NUMBER` | B | VAT registration number printed on invoices; VAT is charged only when this is set and the rate is above 0 | unset |
| `NEXT_PUBLIC_ALLOW_INDEXING` | D, C | `true` lets search engines index the site; anything else blocks | unset (blocked) |
| `ALERT_EMAIL` | D | Where outage alerts go | `ADMIN_EMAIL`, then the concierge address |

No other new variables. Existing ones are unchanged.

### 2.6 Schedule (`vercel.json`, owner B)

```json
{ "crons": [{ "path": "/api/cron/close-auctions", "schedule": "*/15 * * * *" }] }
```
UNKNOWN: whether the Vercel project is on the Hobby plan. Hobby accepts only daily cron schedules and refuses a deployment with a more frequent one (INFERRED from Vercel's published plan limits, not checked here). Before merging, Mario checks the plan; on Hobby, B's file must use `"0 7 * * *"` and the 15-minute call comes from an external scheduler (documented by D: a crontab line on the home server calling the endpoint with the secret every 15 minutes). Lazy close (problem 1) means winners can pay as soon as the lot ends either way; only the emails wait for the next run.

### 2.7 TypeScript functions in `lib/`

**C, `lib/rate-limit.ts`**
```ts
export function rateLimit(key: string, limit: number, windowMs: number): boolean;            // unchanged, in-memory fallback
export function rateLimitBucket(key: string): string;                                        // 'rl:' + sha256(key) hex, first 40 chars
export async function checkRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean>;
export function clientIp(request: Request): string;                                          // unchanged
export function visitorCountry(request: Request): string;                                    // unchanged
```
**C, `lib/supabase/actor.ts`** (new): `export async function getWriteClient(): Promise<{ client: SupabaseClient; userId: string | null } | null>`.
**C, `lib/leads.ts`**: `submitLead(input, client?)` unchanged signature; when `client` is omitted it uses `getWriteClient()`; maps `PT429` to `{ ok:false, status:429, error:'Too many requests. Please wait a moment and try again.' }`.
**C, `lib/auth.ts`**
```ts
export function safeNextPath(value: string | null | undefined, fallback?: string): string;
export type AdminAccess = 'sign-in' | 'deny' | 'mfa' | 'allow';
export function adminAccessDecision(input: { signedIn: boolean; role: string | null; aal: 'aal1' | 'aal2' | null }): AdminAccess;
export async function getAssuranceLevel(supabase: SupabaseClient): Promise<'aal1' | 'aal2' | null>;
export async function requireAdmin(nextPath?: string): Promise<SessionContext>;      // now also requires aal2 → redirect('/admin-mfa?next=…')
export async function requireAdminRole(nextPath?: string): Promise<SessionContext>;  // role admin, any aal (for /admin-mfa only)
```
**C, `lib/audit.ts`** (new): `export async function logAdminAction(supabase: SupabaseClient, action: string, target?: { type: string; id: string }, details?: Record<string, unknown>): Promise<void>` (never throws).
**C, `app/(site)/account/bid-status.ts`** (new): `export function bidStatusLabel(bid: Pick<MyBid, 'status' | 'payment_status' | 'payment_due_at'>): { label: string; tone: 'green' | 'red' | 'neutral' }`.

**B, `lib/constants.ts`**: `FEES` adds `auctionPaymentDays: 7`, `checkoutSessionMinutes: 31`, `checkoutHoldMinutes: 36`, `bankTransferHoldDays: 7`; `LEAD_TYPE_LABELS.stay_enquiry = 'Stay enquiry'`.
**B, `lib/money.ts`** (new)
```ts
export function parseVatRate(raw: string | undefined): number;
export function buyerFeeVatRate(): number;                 // 0 unless BUYER_FEE_VAT_RATE > 0 and COMPANY_VAT_NUMBER set
export function roundUsd(amount: number): number;
export function directBuyAmounts(priceUsd: number, feeRate: number, vatRate: number): { baseUsd: number; feeUsd: number; vatUsd: number; totalUsd: number };
export function auctionInvoiceAmounts(hammerUsd: number, premiumRate: number, vatRate: number): { hammerUsd: number; premiumUsd: number; vatUsd: number; totalUsd: number };
export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean;
```
**B, `lib/cron.ts`** (new): `export function isCronAuthorised(authorization: string | null, secret: string | undefined): boolean`.
**B, `lib/auction-close.ts`** (new): `export async function runCloseAuctions(deps: { rpc: (fn: string, args: object) => Promise<{ data: unknown; error: { message: string } | null }>; from: SupabaseClient['from']; send: (m: EmailMessage) => Promise<EmailResult>; now?: () => Date }): Promise<{ closed: number; notified: number; released: number; pruned: unknown }>`.
**B, `lib/stripe-webhook.ts`** (new): `export async function handleStripeEvent(event: Stripe.Event, deps: {...}): Promise<{ duplicate: boolean }>` and `export function holdErrorResponse(error: { code?: string; message: string }): { status: 409 | 410 | 429 | 500; body: { error: string; reserved_until?: string } }`.
**B, `lib/email-money.ts`** (new): `auctionWonEmail(lot: ClosedLot): EmailMessage`, `auctionReserveNotMetEmail(lot: ClosedLot): EmailMessage`, `auctionAdminSummaryEmail(lots: ClosedLot[]): EmailMessage`, `paymentConflictEmail(p: { sessionId: string; listingTitle: string | null; amount: string; buyerEmail: string | null }): EmailMessage`. Each sets `template` and `related`.

**D, `lib/data.ts`**
```ts
export const DATA_UNAVAILABLE_DIGEST = 'RL_DATA_UNAVAILABLE';
export class DataUnavailableError extends Error { readonly digest: string; readonly scope: string; constructor(scope: string, cause?: unknown) }
export function isDataUnavailable(error: unknown): error is DataUnavailableError;
export const LISTING_COLUMNS: string;   // adds hold_period_days,auction_closed_at
```
**D, `lib/seo.ts`** (new): `isIndexingAllowed(): boolean`; `robotsConfig(allowed: boolean, siteUrl: string): MetadataRoute.Robots`; `listingStructuredData(listing: Listing, siteUrl: string): Record<string, unknown> | null`.
**D, `lib/health.ts`** (new): `export const EXPECTED_SCHEMA_VERSION = '20261123000000'`; `export function buildHealthReport(input: {...}): { httpStatus: 200 | 503; body: HealthBody }`.
**D, `lib/alerts.ts`** (new): `export async function notifyOutage(scope: string, detail: string): Promise<void>`.
**D, `lib/email.ts`**: `EmailMessage` adds `template?: EmailTemplate; related?: { type: string; id: string }`; `export type EmailTemplate = 'lead_notification' | 'lead_confirmation' | 'registration_certificate' | 'dealer_application' | 'payment_notification' | 'auction_won' | 'auction_reserve_not_met' | 'auction_admin_summary' | 'payment_conflict' | 'ops_alert' | 'other'`; existing builders set their template; `sendEmail` signature unchanged, logs to `email_log`.
**D, `lib/stays.ts`** (new): `STAY_TYPES = ['villa','chalet','cottage'] as const`; `STAY_METADATA_KEYS` (the 9 keys in the Stays section, identical to the SQL whitelist); `parseStayEnquiry(body: Record<string, unknown>, today?: Date): { ok: true; input: LeadInput } | { ok: false; error: string }`.
**D, `components/forms/LeadForm.tsx`**: optional prop `endpoint?: string` (default `'/api/leads'`).

---

## 3. File ownership (no overlaps)

Builders edit only these files plus new files they create inside their area.

**A Database:** `supabase/schema.sql`, `supabase/seed.sql`, `supabase/migrations/**` (only `20261123000000_phase1.sql`), `tests/sql/**`, `types/index.ts`, `tests/unit/db-schema.test.ts` (new: migration file exists; `app_schema_version` returns `20261123000000` in both files; every `create table if not exists public.*` in the migration also appears in `schema.sql`). A also verifies idempotency once by running `bash /c/Users/mario/tools/rl-phase1-dbtest.sh upgrade supabase/migrations/20261123000000_phase1.sql tests/sql/*.sql` (the migration is applied a second time as a test file).
SQL test files (each wrapped in `begin; … rollback;`, creating its own users via `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)`, switching identity with `select set_config('request.jwt.claims', '{"sub":"…","role":"authenticated","aal":"aal2"}', true); set local role authenticated;` and `reset role;`, failing with `raise exception 'FAIL: …'`): `10_auctions.sql`, `20_payments_holds.sql`, `30_listing_guard.sql`, `40_public_writes.sql`, `50_admin_mfa_audit.sql`, `60_ops.sql`, `70_grants.sql` (anon and authenticated have no privileges on `auction_results` except as granted, `listing_holds`, `stripe_events`, `rate_limits`, `email_log`, `cron_runs`, `audit_log`; every new function's execute rights match section 2.2 using `has_function_privilege`).

**B Money:** `app/api/stripe/**` (incl. new `availability/route.ts`), `app/api/cron/**` (new), `vercel.json` (new), `lib/stripe.ts`, `lib/constants.ts` (FEES, VAT and the one `LEAD_TYPE_LABELS` line), `lib/money.ts`, `lib/cron.ts`, `lib/auction-close.ts`, `lib/stripe-webhook.ts`, `lib/email-money.ts` (all new), `app/api/bids/**`, `components/listing/ContactCard.tsx`, `components/listing/AuctionBox.tsx`, `app/(site)/invoice/**` (new), `app/(site)/checkout/**`, `app/(site)/terms/page.tsx` (sections 5 and 6 wording only: hold period, payment within 7 days of the invoice, VAT only when shown), `docs/MONEY-PHASE1.md` (new), `tests/unit/money*.test.ts`.

**C Security:** `lib/auth.ts`, `middleware.ts` (aal2 for `/admin`, admin role for `/admin-mfa`, signed-in for `/invoice`), `lib/rate-limit.ts`, `lib/leads.ts`, `lib/supabase/actor.ts` (new), `lib/audit.ts` (new), `lib/listing-form.ts`, `next.config.mjs` (`X-Robots-Tag` only), `app/admin/**`, `components/admin/**` (incl. `ListingEditor.tsx`, `AdminNav.tsx`, new `MfaPanel.tsx`), `app/admin-mfa/**` (new), `app/auth/callback/route.ts`, `app/(site)/sign-in/**`, `app/api/leads/**`, `app/api/sponsor/**`, `app/api/sponsor-events/**`, `app/api/deal-room/**`, `app/api/dealers/**`, `app/(site)/account/**`, `tests/unit/security*.test.ts`.

**D Reliability/SEO/Stays:** `lib/data.ts`, `lib/email.ts`, `lib/seo.ts`, `lib/health.ts`, `lib/alerts.ts`, `lib/stays.ts` (new ones), `app/robots.ts`, `app/sitemap.ts`, `app/layout.tsx` (robots metadata only), `app/(site)/listing/[slug]/page.tsx` (structured data, showcase noindex, `generateStaticParams` catch), `app/error.tsx`, `app/global-error.tsx`, `app/api/health/**` (new), `app/api/listings/**` (503 on data errors), `app/api/stays/**` (new), `app/(site)/stays/**` (new), `components/forms/LeadForm.tsx` (`endpoint` prop), `components/layout/Footer.tsx` (one link), `.env.example`, `DEPLOYMENT_GUIDE.md` (a "Phase 1 upgrade" section), `docs/OPERATIONS-PHASE1.md` (new), `tests/unit/reliability*.test.ts`.

**Nobody edits:** `blender/**`, `package.json`, `package-lock.json`, `README.md`, `SPEC.md`, other pages and components not listed.

---

## 4. Test index

| Problem | SQL test (A) | Unit test |
|---|---|---|
| 1 | `10_auctions.sql` | `money-cron.test.ts`, `money.test.ts` (B) |
| 2 | `20_payments_holds.sql` | `money-webhook.test.ts` (B) |
| 3 | `20_payments_holds.sql` | `money-webhook.test.ts`, `money.test.ts` (B) |
| 4 | `30_listing_guard.sql` | none (database rule) |
| 5 | `10_auctions.sql` | `security-account-bid-status.test.ts` (C) |
| 6 | `10_auctions.sql` | none |
| 7 | `20_payments_holds.sql` | `security-listing-form.test.ts` (C) |
| 8 | none | `money.test.ts` (B) |
| 9 | none | `security-next-path.test.ts` (C) |
| 10 | `40_public_writes.sql` | `security-rate-limit.test.ts` (C) |
| 11 | `50_admin_mfa_audit.sql` | `security-mfa.test.ts` (C) |
| 14 | none | `reliability-seo.test.ts` (D) |
| 15 | none | `reliability-data.test.ts` (D) |
| 16 | `60_ops.sql` | `reliability-health.test.ts`, `reliability-email.test.ts` (D) |
| Stays | `60_ops.sql` | `reliability-stays.test.ts` (D) |
| Grants | `70_grants.sql` | `db-schema.test.ts` (A) |

Manual checks after integration (not automated in Phase 1; the browser suite is Phase 2): `next build` with a deliberately wrong Supabase URL shows the "Temporarily unavailable" page with a 5xx status, not 200 or 404; the MFA enrol and verify flow against the private local Supabase with a test admin; a Stripe **test-mode** checkout is not part of Phase 1 (no Stripe connection is allowed in this phase).

---

## 5. Integration order

1. A lands first (schema, migration, types); both database modes green.
2. C's `lib/` contracts (`rate-limit`, `actor`, `leads`, `auth`, `audit`) next, because B and D call them.
3. B and D in either order.
4. Final pass on the integrated branch: `npm run typecheck`, `npm run lint`, `npm test`, both database modes, then the manual checks above. Commit per builder with a clear message and the trailer line. No push.

---

## 6. Out of scope for Phase 1 (recorded so nobody builds it now)

Proxy bidding, outbid and ending-soon emails, bid cancellation tool, named staff accounts, the browser test suite and CI, the redesign, Rolex imagery removal and copy promises (problem 12 and 13), server-side translations, FX rate locking, Connect refund and reversal handling, dealer plan billing fixes, the Cloudinary dealer-signature gap, nonce-based CSP.
