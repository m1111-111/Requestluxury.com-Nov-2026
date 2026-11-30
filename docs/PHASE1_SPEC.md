# RequestLuxury: Phase 1 specification (safety and money)

Branch `phase1-safety-money`, base commit `024567a` (original site `ac000cd` plus Vitest).
Written 23 Nov 2026 by the lead architect for four builders working in parallel (A Database, B Money, C Security, D Reliability/SEO/Stays). **Revision 2** (same day) applies the hostile review of revision 1 (`7f0f512`); every point and its decision is in section 8.

Sources: the review findings and verifier verdicts (21 Nov 2026), "RequestLuxury - review and plan (21 Nov 2026)" (Phase 1 = problems 1-11 and 14-16) and "Stays, Experiences, Dining and Drinks plan (22 Nov 2026)" (section 3 and the separation rules in sections 7-8).

Labels used below: **VERIFIED** = read in this repository today; **INFERRED** = reasoned from the code or the framework; **UNKNOWN** = not checkable from here.

---

## 0. Ground rules for every builder

1. **Hard rules.** Never connect to, write to or deploy to the real Supabase project, Vercel, Stripe or Resend. No `git push`. No secrets in code or commits; do not read or print values from `.env*` files. Do not touch `blender/`. Plain British English in all user-facing text. No real person's name, and no personal file path, in code, copy, comments or committed documents (write "the account owner"). No new npm dependencies (none are needed; Supabase returns the TOTP QR code as an SVG data URI).
2. **Edit only your own files** (section 3) plus new files you create inside your area. Every file has exactly one owner. If you need a change in someone else's file, it is listed in their section; code against the contracts in section 2 and do not stub their module in your source (use `vi.mock` in tests only).
3. **Smallest robust change.** Follow the existing patterns: `cleanText`/`isUuid`/`readJson` from `lib/validation.ts`, `NextResponse.json({ error }, { status })`, `export const runtime = 'nodejs'` and `dynamic = 'force-dynamic'` on API routes, security-definer SQL with `set search_path = ''`, existing CSS classes (`container-rl`, `display`, `btn btn-dark`, `btn btn-outline`, `input`, `card`, `chip`). Do not change the visual design except where a fix needs new UI.
4. **No schedule more often than every 15 minutes.** A per-minute cron previously exhausted a free database plan.
5. **Money and law.** Buyer-fee VAT is configurable and **off by default (rate 0)**: the company's VAT registration is not confirmed. No package-travel bundling: a stay enquiry is one subject, with no basket and no payment, and no cross-selling around it. Code never refunds, transfers or moves money on its own; refunds stay a manual Stripe Dashboard action by a person.
6. **Service client in public routes.** A route reachable without sign-in may use the service client only to: call the RPCs named for it in section 2 (`create_lead`, `unlock_deal_room`, `submit_dealer_application`, `rate_limit_hit`, `reserve_listing`, `attach_hold_session`, `release_listing_hold`, `close_auction`, `apply_checkout_session`, `claim_notification`, `release_notification`, `stripe_event_begin`, `stripe_event_finish`, `cron_*`, `pending_auction_notifications`, `close_due_auctions`, `release_expired_holds`, `prune_operational_data`), insert into `sponsor_events`, and insert into `email_log`. Every listing lookup in a public route uses `getPublicClient()` (row-level security then hides non-approved listings). The one existing exception, the dealer `stripe_account_id` lookup in checkout, stays as it is.
7. **Lock order (all definer functions and triggers).** `payments` row (by session id) → `listings` row (`select … for update`) → `listing_holds` rows → `auction_results` row → anything else. No function takes a listing lock after a hold or result lock. A unique-index race is never surfaced to callers: `reserve_listing` maps `unique_violation` to `PT409`; first inserts use `insert … on conflict do nothing` followed by `select … for update`.
8. **Database tests.** The private test script `rl-phase1-dbtest.sh` lives outside the repository; its path is given in each builder's brief. Below, `$RL_DBTEST` means that path.
9. **Definition of done (each builder):** `npm run typecheck`, `npm run lint` and `npm test` pass; every new behaviour has the automatic test named in section 4; builder A additionally runs, all green:
   ```bash
   bash "$RL_DBTEST" fresh   tests/sql/*.sql
   bash "$RL_DBTEST" upgrade tests/sql/*.sql
   # re-runs (copies made in a scratch folder outside the repo, named so they sort first):
   #   00a_rerun_phase1.sql = supabase/migrations/20261123000000_phase1.sql
   #   00b_rerun_lockdown.sql = supabase/migrations/20261123000100_phase1_lockdown.sql
   #   00c_rerun_schema.sql = supabase/schema.sql
   bash "$RL_DBTEST" fresh   <scratch>/00c_rerun_schema.sql tests/sql/*.sql
   bash "$RL_DBTEST" upgrade <scratch>/00a_rerun_phase1.sql <scratch>/00b_rerun_lockdown.sql <scratch>/00c_rerun_schema.sql tests/sql/*.sql
   ```
   and the one-off compatibility check in 0.1.

### 0.1 Compatibility with the original site, deploy order and rollback

The task requires that the original live site (`ac000cd`) keeps working for anyone not yet upgraded. So the database change comes in **two migration files**:

| File | Content | Effect on an `ac000cd` deployment |
|---|---|---|
| `supabase/migrations/20261123000000_phase1.sql` (**additive**) | new tables, columns, sequence, functions, triggers, policies on new tables, the back-fill (2.1), the full privilege block **keeping every `ac000cd` grant**, `revoke delete on auction_bids from authenticated`, `app_lockdown_applied()` returning `false` | none that breaks it: old grants and the role-only `is_admin()` stay; bids on showcase or closed lots, dealer edits to live auctions and enquiries on non-approved listings are now refused (these are the fixes) |
| `supabase/migrations/20261123000100_phase1_lockdown.sql` | drop `leads_public_insert` and `sponsor_events_public_insert`; revoke `insert` on `leads`, `sponsor_events` from `anon, authenticated`; revoke execute on `create_lead`, `unlock_deal_room`, `submit_dealer_application` from `anon`; `is_admin()` requires `aal2`; `app_lockdown_applied()` returns `true`; `notify pgrst, 'reload schema'` | breaks the old site's anonymous forms, sponsor counting and (until MFA) admin, by design |

**Deploy order** (builder D writes it into `docs/OPERATIONS-PHASE1.md` and `DEPLOYMENT_GUIDE.md`):
1. Apply the additive migration. The old site keeps working.
2. Deploy and promote the Phase 1 code. `/api/health` must answer 200 (full check reports `schema.lockdown: false`, status `degraded`).
3. The account owner signs in to `/admin`, enrols the first MFA factor straight away (problem 11) and confirms `/admin` opens at aal2.
4. Apply the lockdown migration. Full health check now reports `lockdown: true`, status `ok`.

**Rollback.** Before step 4: redeploy `ac000cd`; nothing else is needed. After step 4: apply `supabase/rollback/20261123000100_phase1_lockdown_rollback.sql` (re-creates the two policies and grants exactly as in `ac000cd`, restores the role-only `is_admin()`, sets `app_lockdown_applied()` to `false`), then redeploy `ac000cd`. The additive migration is never rolled back (its objects are unused by the old code).

**Atomic application.** The migration files contain **no** `begin;`/`commit;` (see section 8, item 23). They are applied with `psql --single-transaction -v ON_ERROR_STOP=1 -f <file>` (documented), and the Supabase CLI used by the test script applies each file as one unit (INFERRED). No statement in them may require running outside a transaction (no `create index concurrently`, no `alter type … add value`).

**Version markers.** `app_schema_version()` returns `'20261123000000'` from the additive file onward; `app_lockdown_applied()` tells the two states apart.

**One-off compatibility check (builder A, not in the regular suite).** In a temporary copy of the checkout without the lockdown file, run `bash "$RL_DBTEST" upgrade tests/sql/compat/01_ac000cd_still_works.sql`: as `anon`, `create_lead` on an approved listing works and a direct `sponsor_events` insert works; an admin with an `aal1` claim still gets `is_admin() = true`; `select <ac000cd listing columns>` works as `anon`. Then, in the normal checkout, `upgrade` with `supabase/rollback/…_rollback.sql` and the same compat file passes too.

**Preview deployments.** Phase 1 code against an un-migrated database fails every listing query (`LISTING_COLUMNS` selects new columns). Preview deployments must point at a separate or already migrated database, never at an un-migrated production one.

**Deploying during an outage.** Building `/`, `/auctions` and `sitemap.ts` fails while the database is paused or down (problem 15, by design: the build must not cache an empty shop). The documented rule: un-pause or restore the database first, then deploy.

---

## 1. Problems: what is wrong, the fix, files, tests

Line numbers refer to `024567a` (same as `ac000cd` for these files). Owner letters in brackets. Exact user-facing wording is collected in 2.11; when a problem quotes text, 2.11 is the source of truth.

### Problem 1. Auctions never close, no winner notice, no invoice

**Wrong.** Nothing closes a lot. `auction_state.ended` is only `auction_end_time <= now()` (`supabase/schema.sql:867`); there is no cron, no `vercel.json`, no close function. Settlement recomputes the amount from live state at payment time (`app/api/stripe/checkout/route.ts:206-218`), so deleting the winning bid (`schema.sql:185-186` cascade, `:1198` delete grant) lets the runner-up pay the deleted winner's price. No winner or admin email, no invoice document.

**Fix.**
- [A] Table `auction_results` (one row per closed lot, frozen at close). Column `listings.auction_closed_at`. `close_auction` and `close_due_auctions` (2.2.14) close a lot under the listing lock and **re-check** after taking it: `is_auction and auction_end_time <= now() and auction_closed_at is null`; otherwise return the existing result (`already_closed = true`) or `null` (not ended, for example a bid has just extended it). Hammer = `max(bid_amount_usd)` from `auction_bids`; winner = bidder of that bid (earliest `created_at` on a tie); reserve met = `reserve_price_usd is null or hammer >= reserve_price_usd`. The generated columns `current_highest_bid_usd` and `reserve_met` are **not** used (they go stale after bid or profile deletion). Outcome: `void` when `is_showcase` or `moderation_status <> 'approved'` (for example a suspended dealer's lot, `app/admin/actions.ts:201`, VERIFIED); else `no_bids`, `reserve_not_met` or `sold`. The bid trigger refuses bids once `auction_closed_at` is set and uses `clock_timestamp()` (not `now()`) for its end-time check. `auction_state` and `my_bids` expose the result; `pending_auction_notifications` lists what still needs an email (lots closed lazily included); `claim_notification`/`release_notification` make each email go out once. `my_invoice` returns an invoice to its winner or an admin. `admin_set_auction_result_status` lets an admin (aal2) mark a result settled off-line as `paid` or `cancelled`. Revoke `delete` on `auction_bids` from `authenticated`. The additive migration **back-fills** lots that ended before cut-over (2.1).
- [B] `GET|POST /api/cron/close-auctions` (Bearer `CRON_SECRET`), algorithm in 2.10. Lazy close: `GET /api/bids` calls `close_auction` (service client, arguments from `closeAuctionArgs()`) when `state.ended && !state.closed`, then re-reads the state; checkout does the same before settlement. Settlement charges the frozen `auction_results.total_usd` (hammer + premium + VAT on premium) only to `winner_id = auth.uid()` with `status = 'awaiting_payment'`; the listing's moderation status does not matter for settlement. Page `/invoice/[number]`. `AuctionBox.tsx` decides "won" from `state.closed` and `state.i_am_winner` and shows `state.total_usd`, never `current × (1 + premium)` (today `AuctionBox.tsx:200-206`, VERIFIED) and never the visitor's clock.
- [C] `/account` labels (problem 5); `/admin` shows results awaiting payment, overdue results and the "Mark paid" / "Cancel result" buttons (2.2.20).

**Files.** A: `supabase/schema.sql`, both migrations, `tests/sql/10_auctions.sql`, `types/index.ts`. B: `app/api/cron/close-auctions/route.ts`, `vercel.json`, `lib/auction-close.ts`, `lib/email-money.ts`, `lib/money.ts`, `app/api/bids/route.ts`, `app/api/stripe/checkout/route.ts`, `app/(site)/invoice/[number]/page.tsx`, `components/listing/AuctionBox.tsx`, `lib/constants.ts`. C: `app/admin/**`, `components/admin/**`.

**Tests.** `tests/sql/10_auctions.sql`: (a) a lot with bids above reserve closes as `sold`, `status = 'awaiting_payment'`, invoice number matches `^RLI-[0-9]{4}-[0-9]{5}$`, `total_usd = hammer + premium + vat` with the rounding in 2.3, hammer equals the highest `auction_bids` row even after `current_highest_bid_usd` is set wrong as `postgres`; (b) below reserve gives `reserve_not_met` and no invoice number; (c) no bids gives `no_bids`; (d) a showcase lot gives `void`, and so does an archived (non-approved) auction; (e) calling `close_auction` twice returns `already_closed = true` and creates no second row or invoice number; (f) after close, set `auction_end_time = now() + interval '1 hour'` as `postgres` (because `now()` is fixed inside the test transaction), then a bid raises "This auction has closed"; (g) deleting the winning bid row as `postgres` after close does not change `auction_results`; (h) `authenticated` cannot `delete` from `auction_bids`; (i) `close_due_auctions` skips lots whose end time is in the future; `close_auction` on a lot whose end time was moved into the future returns `null`; (j) `my_invoice` returns the invoice to the winner, `null` to another signed-in user, and `anon` gets permission denied (SQLSTATE `42501`); (k) `pending_auction_notifications` lists a lot closed by `close_auction` (lazy close) until `claim_notification('auction_winner', id)` succeeds; a second claim returns false; after `release_notification` it is listed again; (l) `admin_set_auction_result_status` as admin aal2 sets `paid` with a note and archives the listing; as aal1 or a non-admin raises `42501`; from `paid` raises `22023`; (m) back-fill: in `upgrade` mode the seed's ended auctions have results with `winner_notified_at` and `admin_notified_at` set, and a lot with a paid `auction_settlement` payment has `status = 'paid'` (test inserts the payment and calls `backfill_auction_results` itself in `fresh` mode). `tests/unit/money-cron.test.ts`: `isCronAuthorised` rejects a missing secret, a wrong token and a missing header, accepts the exact Bearer token; `runCloseAuctions` (with injected fakes) returns `skipped: 'busy'` and sends nothing when `cron_try_begin` returns null; sends one winner email per claimed `sold` lot, none for `void`/`no_bids`; does not send when the claim returns false; releases the claim when the send fails; sends the admin summary once for the claimed lots; always calls `cron_finish`. `tests/unit/money.test.ts`: `auctionInvoiceAmounts` matches the SQL rounding for 3 fixed cases; `closeAuctionArgs` returns `FEES.auctionPremiumRate`, `buyerFeeVatRate()` and `FEES.auctionPaymentDays`.

### Problem 2. A one-off item or a hold deposit can be paid twice (double-sell)

**Wrong.** Checkout reads the listing and opens a Stripe session with no reservation (`checkout/route.ts:176-185, 195-205, 278-294`); the webhook archives only after payment (`webhook/route.ts:78-85`). Two buyers can both pay. A winner can also open several settlement sessions.

**Fix.**
- [A] Table `listing_holds` with partial unique indexes "one active hold per listing" and "one converted direct sale per listing". Functions `reserve_listing`, `attach_hold_session`, `release_listing_hold`, `release_expired_holds`, `listing_availability`, and the settlement rules inside `apply_checkout_session` (2.2.16, 2.2.17). `reserve_listing` also refuses a second active unpaid hold for the same email on another listing (`PT429`, 2.11) so one address cannot block the catalogue.
- [B] Checkout follows the algorithm in 2.8 exactly: reserve **before** registering the lead; no hold for the off-line answers (no Stripe, or over `FEES.maxOnlineChargeMajor`); per-IP hold limit; resume an open session; "payment page being prepared" while a new hold has no session; "bank transfer awaited" for a completed unpaid session; release the hold whenever a later step fails. The webhook follows 2.9; a `conflict` sets `payments.needs_attention = 'double_sale_refund_required'` and emails the admin once. Never refund automatically. `ContactCard.tsx` shows "Reserved until …", "Reserved" (bank transfer awaited) or "Sold" from `GET /api/stripe/availability` and disables the buy/deposit buttons.
- [C] `/admin` lists payments needing attention and active holds (2.2.20).

**Files.** A: schema, migrations, `tests/sql/20_payments_holds.sql`, `tests/sql/80_concurrency.sql`, types. B: `app/api/stripe/checkout/route.ts`, `app/api/stripe/webhook/route.ts`, `app/api/stripe/availability/route.ts`, `components/listing/ContactCard.tsx`, `lib/stripe.ts`, `lib/checkout-holds.ts` (new), `lib/stripe-webhook.ts`, `lib/email-money.ts`.

**Tests.** `tests/sql/20_payments_holds.sql`: (a) two `reserve_listing` calls by different emails: the second raises `PT409` and its `detail` is the ISO expiry; (b) same email and kind returns the existing `hold_id` with `existing = true` and `created_at`; (c) an expired active hold is released and a new buyer can reserve; (d) `apply_checkout_session(…,'paid')` on a direct buy converts the hold, archives the listing and appends to (does not replace) `admin_notes`; (e) a second paid session for the same listing returns `hold.conflict = true`, `needs_attention = 'double_sale_refund_required'` and leaves one converted hold; (f) `'expired'` and `'failed'` release an active hold; (g) `'pending'` sets `payment_pending_at`, clears `expires_at`, and `release_expired_holds()` does not release it; `'failed'` afterwards does; (h) `listing_availability` returns `available`/`reserved`/`sold` correctly, `reserved_until` null for a pending bank transfer, null for an unknown or rejected listing, and is callable by `anon`; (i) `reserve_listing` is not callable by `anon` or `authenticated`; (j) paid on a **released** hold with no other active or converted hold re-converts it; paid on a released hold while another buyer holds the item gives `conflict = true` and never raises; (k) a paid session found by `metadata.hold_id` when the hold's `stripe_session_id` is null settles that hold; (l) `attach_hold_session` returns true once and false for a second session id, and sets hold `expires_at` = session expiry + 5 minutes; (m) one email with an active unpaid hold on listing X gets `PT429` on listing Y; a hold with `deposit_paid_at` set does not count; (n) direct inserts violating each partial unique index raise `23505` (index exists and works). `tests/sql/80_concurrency.sql` (needs `dblink`, 2.1): two `reserve_listing` calls at once leave one hold and one `PT409`; a bid racing `close_auction` either lands before close (and is in the hammer) or is refused; two paid settlements at once leave one converted hold and one conflict. `tests/unit/money-checkout.test.ts` (fakes for Stripe, `submitLead` and RPCs): reserve is called before `submitLead`; no reserve when Stripe is off or the amount is over the limit; a resume returns the open session's url with `resumed: true`; a double click (existing hold, no session, under 2 minutes) gives 409 "being prepared"; a complete unpaid session gives 409 "bank transfer awaited" and does **not** release the hold; an expired session releases and reserves again once; a session-create failure releases the hold and returns the off-line answer; a `submitLead` failure releases the hold; a fourth new hold from one IP within an hour is released and answered 429; `attach_hold_session` false expires the extra session. `tests/unit/money-webhook.test.ts`: a `conflict` result claims and sends exactly one admin email; `holdErrorResponse` maps `PT409`→409 with `reserved_until` from `details` and the London-time message, `PT410`→410, `PT429`→429.

### Problem 3. Stripe webhook not idempotent; "paid" can go back to "pending"

**Wrong.** `recordSession` upserts on `stripe_session_id` with whatever status the event implies (`webhook/route.ts:46-104`), so a late or repeated `checkout.session.completed` (unpaid) after `async_payment_succeeded` writes `pending` over `paid`; side effects and emails repeat on every redelivery (`:78-103`); update errors of the side effects are ignored; `admin_notes` is overwritten (`:81-84`).

**Fix.**
- [A] Table `stripe_events`; `stripe_event_begin` returns `'process' | 'done' | 'busy'` (5-minute lease), `stripe_event_finish`. `payment_status_allowed` and trigger `payments_status_guard`. **One atomic function `apply_checkout_session`** (2.2.17) records the payment and performs every database side effect (hold settlement, auction result, listing archive, lead status, dealer plan tier, `needs_attention`) in the same transaction. If any part fails, nothing is kept, so Stripe's retry runs everything again. Emails are not sent by SQL: the webhook claims each one with `claim_notification` after the function commits (2.9). New columns `payments.needs_attention`, `payments.hold_id`, `payments.notified_status`, `payments.attention_notified_at`.
- [B] Webhook algorithm in 2.9. `200 {received:true, duplicate:true}` only for `done`; `busy` answers 409 so Stripe retries. `charge.refunded` keeps its direct update; the trigger applies the transition rule.

**Allowed transitions** (identical in SQL `payment_status_allowed` and TS `canTransitionPayment`): same→same; `pending`→`paid`|`failed`|`expired`; `failed`→`paid`; `expired`→`paid`; `paid`→`refunded`; nothing else (`refunded` is final; nothing returns to `pending`).

**Files.** A: schema, migrations, `tests/sql/20_payments_holds.sql`. B: `app/api/stripe/webhook/route.ts`, `lib/stripe-webhook.ts`, `lib/money.ts`.

**Tests.** SQL: (a) `apply_checkout_session` pending then paid: `changed = true`; then pending again: `changed = false`, status stays `paid`; (b) direct `update payments set status='pending'` on a paid row leaves `paid` (trigger); (c) paid→refunded allowed, refunded→paid refused; (d) `stripe_event_begin` returns `process` once, `busy` on a second call within the lease, `process` again after `stripe_event_finish(id, false)` or once the lease is over (set `claimed_at` back as `postgres`), `done` after `stripe_event_finish(id, true)`; (e) `anon`/`authenticated` cannot call any of these; (f) a side-effect failure rolls the payment back: make the listing archive fail (for example a temporary check constraint added as `postgres` inside the test), call `apply_checkout_session(…,'paid')` and catch the error; the payment row is still absent or `pending`; drop the constraint; the second call returns `changed = true` and the listing is archived; (g) `claim_notification('payment', id)` is true once per status, false again for the same status, true again after the status changes. Unit `tests/unit/money-webhook.test.ts` (injected fakes): `done` performs no writes and no emails and returns 200 duplicate; `busy` returns 409 and calls nothing else; a handler failure calls `stripe_event_finish(id,false,…)` and returns 500; a retry after a failed email (claim released) sends the email once; a `completed (unpaid)` after `paid` sends no email. `tests/unit/money.test.ts`: `canTransitionPayment` truth table equals the list above.

### Problem 4. A dealer edit freezes or withdraws a live auction

**Wrong.** `listings_guard` (`schema.sql:461-479`) sets every non-privileged edit to `pending_review` (which stops bidding, `:536-538`, and hides the lot from `auction_state`, `:882`, blocking the winner's settlement), and allows `archived` at any time, even after bids or after the hammer.

**Fix [A].** In `listings_guard`, for a non-privileged UPDATE where `old.is_auction and old.moderation_status = 'approved' and (old.bid_count > 0 or old.auction_closed_at is not null or old.auction_end_time <= now())`: raise `'This auction is live or closed and can no longer be edited. Please contact the concierge desk.'` using errcode `42501`. This covers withdrawal (archive) too. Protect the new columns: non-privileged INSERT sets `auction_closed_at := null`; non-privileged UPDATE keeps `new.auction_closed_at := old.auction_closed_at`. Everything else in the guard is unchanged.
[C] `lib/listing-form.ts` error mapping: show that message unchanged when the database raises it.

**Tests.** `tests/sql/30_listing_guard.sql`: as the owning dealer (`authenticated`, aal1): (a) editing the description of an approved auction with a bid raises; (b) archiving it raises; (c) same for an ended auction with no bids; (d) editing an approved non-auction listing still works and returns it to `pending_review`; (e) a dealer cannot set `auction_closed_at`; (f) an admin (aal2) can still edit; (g) a dealer edit that sets a 10 KB description on an editable listing succeeds (the audit row is written and small, problem 11).

### Problem 5. My Account shows "Won" when the reserve was not met

**Wrong.** `app/(site)/account/page.tsx:126` shows `i_am_highest ? (ended ? 'Won' : 'Leading') : 'Outbid'`; `my_bids()` (`schema.sql:886-900`) returns no reserve or result fields.

**Fix.** [A] `my_bids()` keeps its existing fields and adds the fields in 2.2.12. Before close: `leading`/`outbid` from `auction_bids`. Ended but not yet closed: the status close would decide (`won`, `reserve_not_met`, `lost`, `void`), with `invoice_number` and `payment_due_at` null. After close: from `auction_results`. [C] The account page renders `status` through `bidStatusLabel` (labels in 2.11). The client's clock is no longer used.

**Tests.** SQL `10_auctions.sql`: `my_bids()` for the highest bidder of a reserve-not-met closed lot returns `status = 'reserve_not_met'`, never `won`; for a sold lot `won` with the invoice number; for another bidder `lost`; before the end `leading`/`outbid`; ended but not closed `won` with null invoice number; a void lot `void`. Unit `tests/unit/security-account-bid-status.test.ts`: every `MyBidStatus` maps to the labels in 2.11, including `won` with null `invoice_number`; `reserve_not_met` and `void` never map to a label containing "Won".

### Problem 6. Bids accepted on fictional showcase lots

**Wrong.** `auction_bids_before_insert` (`schema.sql:534-545`) checks approval, auction mode and end time but not `is_showcase`; the seed's showcase auctions are approved and live.

**Fix.** [A] In the trigger, after the `for update` read: `if v_listing.is_showcase then raise exception 'Showcase lots are illustrative and do not accept bids' using errcode = '22023'; end if;`. [B] `AuctionBox.tsx` shows the showcase notice (2.11) instead of the bid form when `state.is_showcase`; `app/api/bids/route.ts` adds `showcase` to the list of bidder-facing messages and maps `PT429` to 429. [A] `seed.sql` on re-run deletes bids and results on showcase lots and resets their counters (demo data only; the migrations do **not** delete any bid).

**Tests.** SQL `10_auctions.sql`: a verified buyer's bid on a showcase auction raises the showcase message; on an otherwise identical non-showcase lot it succeeds.

### Problem 7. Hold deposits reserve nothing

**Wrong.** Paying a hold deposit only records a payment and resets the lead to `new` (`webhook/route.ts:89-91`); nothing stops another buyer, and there is no hold period, although the terms promise "reserve the asset for the period stated on the listing" (`app/(site)/terms/page.tsx:52`) and nothing states a period.

**Fix.** [A] Column `listings.hold_period_days int not null default 7 check (between 1 and 60)`, in the public column grant. A paid `hold_deposit` keeps the hold `active` with `expires_at = now() + hold_period_days` and sets `deposit_paid_at`; while active, `reserve_listing` refuses other buyers. When it expires, `release_expired_holds` releases it (refund or credit is the concierge's manual job). [B] Checkout line description and `ContactCard.tsx` texts in 2.11; the wording promises only what the platform controls (the item is not offered to anyone else **on RequestLuxury**; we **ask** the dealer to hold it). Terms section 5: say the period is shown on the listing and starts when the deposit is received; refunds are handled by the concierge desk (flag for solicitor review in `docs/MONEY-PHASE1.md`). [C] `ListingEditor.tsx` adds a "Hold period (days)" number input shown with the deposit field; `lib/listing-form.ts` parses it (integer 1-60, default 7; message "Enter a hold period between 1 and 60 days.").

**Tests.** SQL `20_payments_holds.sql` plus: after a paid hold deposit, another buyer's `reserve_listing` raises `PT409`; once `expires_at` is in the past (set as `postgres`), `release_expired_holds()` releases it and `listing_availability` returns `available`. Unit `tests/unit/security-listing-form.test.ts` [C]: hold period parsing (missing → 7, 0 and 61 rejected, 14 accepted).

### Problem 8. No VAT on buyer fees (configurable, default 0)

**Wrong.** `FEES` has only `buyerServiceFeeRate 0.035` and `auctionPremiumRate 0.06` (`lib/constants.ts:147-165`); checkout adds fee lines with no VAT (`checkout/route.ts:195-218, 275-276`).

**Fix [B].** `BUYER_FEE_VAT_RATE` (decimal 0-0.25) and `COMPANY_VAT_NUMBER`. `buyerFeeVatRate()` returns the parsed rate **only when `COMPANY_VAT_NUMBER` is also valid**: spaces removed, upper case, matching `^GB([0-9]{9}|[0-9]{12})$` (a placeholder such as `TBC` cannot switch VAT on); otherwise 0, with one `console.warn` for an invalid rate or number. VAT applies to the Buyer's Service Fee and the Winning Bidder Premium only, never to the item price or hammer price. When the rate is above 0: an extra Stripe line "VAT on Buyer's Service Fee (20%)" or "VAT on Winning Bidder Premium (20%)"; the invoice page shows the VAT line and the VAT number; `ContactCard` totals include the VAT (rate from `/api/stripe/availability`, `fee_vat_rate`). When 0 there is no VAT line and no "VAT" wording anywhere (Stripe lines, invoice, card). With Stripe Connect, `application_fee_amount = feeMinor + vatMinor` (the platform owes the VAT). The rate is frozen into `auction_results.vat_rate` at close (via `closeAuctionArgs()`). Invoice page seller block: `COMPANY_LEGAL_NAME`, `COMPANY_NUMBER`, `COMPANY_REGISTERED_OFFICE` (a registered or service address, never a home address); shown when set; the operations checklist requires them before go-live. When the charge currency is not USD the invoice says amounts are shown in US dollars and payment is taken in {currency} at the exchange rate on the day of payment (2.11).

`docs/MONEY-PHASE1.md` has a section "For the accountant": VAT default off and where it would apply; the open questions: VAT registration timing; whether the auctioneer's or margin scheme applies; place of supply for overseas buyers; VAT on agency commission; whether VAT should be frozen when an auction **starts** rather than at close (Phase 1 freezes at close); that prices shown to consumers must include VAT once registered. It also lists every other income line for review: the showroom deposit (already creates Stripe invoices), dealer plans, lead fees and referral commissions; and that invoice numbers `RLI-YYYY-NNNNN` come from a sequence that can have gaps after a rolled-back close (the accountant decides if a gap-free series is required; Phase 2 if so).

**Tests.** `tests/unit/money.test.ts`: `parseVatRate` (undefined, '', 'abc', '-0.1', '0.26' → 0; '0.2' → 0.2); `isValidVatNumber` ('GB123456789' and 'GB 123 4567 89' and 'GB123456789012' true; 'TBC', 'GB12345', '123456789' false); `buyerFeeVatRate` is 0 when the VAT number is missing or invalid even if the rate is set; `directBuyAmounts(100000, 0.035, 0)` gives no VAT, `(100000, 0.035, 0.2)` gives fee 3500.00 and VAT 700.00; application fee includes VAT; with VAT off, the built line items contain no string matching `/VAT/`. Invoice page test (`tests/unit/money-invoice.test.ts`): VAT off renders no "VAT"; another user or a visitor gets `notFound()`.

### Problem 9. Open redirect in `safeNextPath`

**Wrong.** `lib/auth.ts:43-46` accepts `"/\t/evil.com"` (browsers strip the tab and read `//evil.com`). Used at `app/(site)/sign-in/page.tsx:19` and `app/auth/callback/route.ts:13`. Confirmed on the live site by the reviewer.

**Fix [C].** Reject when the value is empty, longer than 512 characters, contains any ASCII control character or whitespace (`/[\u0000- \u007F]/`), contains a backslash, does not start with `/`, or starts with `//`. Then `const url = new URL(value, 'https://rl.invalid')`; reject unless `url.origin === 'https://rl.invalid'`; return `url.pathname + url.search + url.hash`. Also reject paths that start with `/api/` or `/auth/`.

**Tests.** `tests/unit/security-next-path.test.ts`: fallback for `'/\t/evil.com'`, `'/\n/evil.com'`, `'/\r/evil.com'`, `' /x'`, `'//evil.com'`, `'/\\evil.com'`, `'\\\\evil.com'`, `'https://evil.com'`, `'javascript:alert(1)'`, `'/api/health'`, `null`, `''`; accepts `'/account'`, `'/listing/abc?x=1#top'`, `'/admin'`, `'/%2F%2Fevil.com'` (stays a same-site path).

### Problem 10. Anonymous direct database writes bypass the app's rate limits

**Wrong.** `anon` may insert into `leads` (`schema.sql:1095-1098, 1201-1202`) and `sponsor_events` (`:1140-1143, 1215`) and execute `create_lead`, `unlock_deal_room`, `submit_dealer_application` (`:1234-1236`) with the published anon key; `create_lead` returns dealer WhatsApp numbers and `lead_fee_tier_gbp` (the price band of "price on request" listings) to anyone (`:692-706`). The only limiter is an in-memory `Map` per serverless instance (`lib/rate-limit.ts:6-25`).

**Fix.**
- [A] Table `rate_limits` and `rate_limit_hit` (service only). Lockdown migration: revoke `insert` on `leads` and `sponsor_events` from `anon` and `authenticated`, drop `leads_public_insert` and `sponsor_events_public_insert`, revoke execute on `create_lead`, `unlock_deal_room`, `submit_dealer_application` from `anon` (keep `authenticated` and `service_role`). Additive migration: inside those three functions and in the bid trigger, when `public.request_role() = 'authenticated'`, a per-user limit (create_lead 30 per hour; submit_dealer_application 3 per day; bids 30 per minute) raising `'Too many requests. Please wait a moment and try again.'` with errcode `PT429`. Because the service client makes `is_privileged()` true (VERIFIED, `schema.sql:313-316`), `create_lead` and `unlock_deal_room` **themselves** refuse a listing that is not `approved`, whatever the caller's role (`'This listing is not available'`, `22023`); only direct inserts by admin tools keep the privileged path. `create_lead` returns `lead_fee_tier_gbp` only when `is_privileged()` or `is_admin()`, else 0. Note: a call that raises rolls back its own `rate_limit_hit` increment, so these database limits count successful writes only; the app limits (below) count attempts.
- [C] `lib/rate-limit.ts` gains `checkRateLimit` (database-backed through `rate_limit_hit` with the service client; bucket keys SHA-256 hashed; falls back to the in-memory limiter, logging once, when the service key is missing or the call fails). `clientIp` reads, in order, `x-vercel-forwarded-for`, `x-real-ip`, then the first `x-forwarded-for` entry, then `'unknown'`. Vercel sets the first two itself and overwrites a client-sent `x-forwarded-for` (INFERRED from Vercel's documentation); whether Cloudflare proxies the domain in front of Vercel is UNKNOWN and is an owner checklist item (if it does, every visitor would share Cloudflare's addresses; Phase 2 adds `cf-connecting-ip` handling). `lib/supabase/actor.ts` `getWriteClient()` returns the signed-in member's session client, or the service client for anonymous visitors. Public write routes use both: `/api/leads`, `/api/deal-room`, `/api/dealers/apply`, `/api/sponsor-events`, `/api/sponsor/click`; listing title lookups there use `getPublicClient()`. Sponsor events are counted at most once per IP per sponsor per event type per 30 minutes. The leads route sends the buyer confirmation at most 3 times per address per 24 hours (the lead is still registered and the admin still notified). `submitLead` maps `PT429`→429, `22023`→400 (message from the database when it is one of the known buyer messages, else "Please check the details and try again."), connection errors (`fetch failed`, timeout, `PGRST000`-`PGRST003`, 5xx) →503 "Our enquiry service is briefly unavailable. Please try again in a few minutes."; `/api/leads` sends that 503 with `Retry-After: 120`.
- [B] `/api/stripe/checkout`, `/api/bids`, `/api/bids/verification` use `checkRateLimit`; checkout registers its lead with `getWriteClient()`.
- [D] `/api/stays/enquiry` uses the same helpers.

**Limits (key → max per window):** leads `leads:ip:{ip}` 10/60 s and `leads-hour:ip:{ip}` 30/3600 s; WhatsApp clicks additionally `wa:ip:{ip}` 10/3600 s; confirmation email `confirm:email:{email}` 3/86400 s; deal room `dealroom:ip:{ip}` 8/60 s and 30/3600 s; dealer application `apply:ip:{ip}` 4/600 s; sponsor impression `imp:ip:{ip}` 60/60 s plus `imp:{sponsorId}:ip:{ip}` 1/1800 s; sponsor click `click:ip:{ip}` 30/60 s plus `click:{sponsorId}:ip:{ip}` 1/1800 s; checkout `checkout:ip:{ip}` 8/60 s; new holds `hold:ip:{ip}` 3/3600 s (counted only when `reserve_listing` created a new hold, 2.8); bids `bids:ip:{ip}` 20/60 s; verification `verify:ip:{ip}` 4/60 s; stays `stays:ip:{ip}` 5/60 s and 20/3600 s.

**Tests.** `tests/sql/40_public_writes.sql`: as `anon`: direct insert into `leads` fails; into `sponsor_events` fails; `create_lead`, `unlock_deal_room`, `submit_dealer_application`, `rate_limit_hit` fail with permission denied; as `service_role`: `create_lead` works and returns a reference, but on a `pending_review`, `rejected` or `archived` listing raises "This listing is not available"; as `authenticated`: the 31st `create_lead` within an hour raises `PT429`, `create_lead` returns `lead_fee_tier_gbp = 0`, and `create_lead` with `p_lead_type = 'stay_enquiry'` and an extra metadata key is refused by the trigger (stays bypass). `rate_limit_hit('t', 2, 60)` returns true, true, false. `tests/unit/security-rate-limit.test.ts`: `checkRateLimit` calls `rate_limit_hit` with a hashed bucket (no raw IP in the argument), returns its boolean, falls back to memory when the service client is null or the RPC errors; `clientIp` prefers `x-vercel-forwarded-for` over a spoofed `x-forwarded-for`; `/api/leads` returns 400 for `lead_type: 'stay_enquiry'`; `submitLead` maps `PT429`, `22023` and a connection error as above.

### Problem 11. Admin is single-factor with no audit log

**Wrong.** Admin is whoever confirms `concierge@requestluxury.com` (`schema.sql:22-26, 343-385`); `is_admin()` (`:303-309`), middleware (`middleware.ts:78-83`) and `requireAdmin` (`lib/auth.ts:35-40`) check the role only: password alone gives full control. There is no audit table.

**Fix.**
- [A] `public.request_aal()`. Lockdown migration: `is_admin()` also requires `request_aal() = 'aal2'` (Supabase Auth MFA, TOTP), everywhere it is used. Table `audit_log` (append-only) and trigger function `audit_row_change` per 2.2.5 (which tables and operations, row shape, never fails the parent write). `profiles.role` and `is_verified_buyer` changes are **always** audited, with actor `system` when no user is signed in (promotion to admin happens in `handle_user_updated`, `schema.sql:366-385`). Function `log_admin_action`. `admin_overview` adds counters, `admin_money_attention` the lists (2.2.20).
- [C] `adminAccessDecision` drives middleware and `requireAdmin`: no user → sign-in; role not admin → sign-in with `reason=admin`; admin at aal1 → `/admin-mfa?next=…`; admin at aal2 whose last TOTP proof is older than 12 hours (from the JWT `amr` entry with method `totp`, INFERRED from the Supabase token format) → `/admin-mfa?next=…`; otherwise allow. Page `/admin-mfa` (outside `app/admin/`) with `components/admin/MfaPanel.tsx`: if the user has **no verified factor**, enrol a TOTP factor (`supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: 'RequestLuxury admin' })`, QR code plus the secret as text; stale unverified factors are removed first); if a verified factor exists, only challenge and verify it (`challengeAndVerify`); enrolment is never offered then. When a factor is verified for the first time, the server action logs `admin.mfa_factor_added` and emails `ADMIN_EMAIL` and the concierge address (`mfaFactorAddedEmail`, template `mfa_factor_added`). On every successful verify, log `admin.mfa_verified` and go to `next`. Pages `/admin/audit` (latest 200 rows) and `/admin/emails` (latest 200 `email_log` rows), linked from `AdminNav`. `lib/audit.ts` `logAdminAction` for admin server actions that do not change a table row.
- [D] `docs/OPERATIONS-PHASE1.md`: the first factor is enrolled by the account owner straight after deploy (an attacker holding the admin password could otherwise enrol first); whether Supabase lets an aal1 session enrol a second factor through the API is UNKNOWN, so the owner checks Supabase Auth → Users → the admin's factors after every "factor added" email and monthly; recovery (the account owner removes the factor in Supabase Auth → Users, then enrols again).

**Tests.** `tests/sql/50_admin_mfa_audit.sql`: (a) admin with claims `aal1`: `is_admin()` false, cannot read `leads`, `admin_overview()` returns null; (b) with `aal2`: true and can; (c) admin aal2 approving a dealer writes one `audit_log` row (`action = 'dealers.update'`, `details.changed` contains `status`, `details.new.status = 'approved'`); (d) a non-admin `authenticated` user cannot select, insert, update or delete `audit_log`; (e) admin aal2 cannot update or delete `audit_log`; (f) `log_admin_action` by a non-admin raises `42501`; (g) a bid (internal write) does not create a `listings.update` row; (h) an `apply_checkout_session` status change writes a `payments.update` row with actor role `system`; (i) promoting a profile to `admin` as `postgres` (no user) writes `profiles.update` with actor role `system`; (j) a visitor `create_lead` writes no `leads` audit row; an admin status change on that lead writes `leads.update`; (k) a `details` value longer than 200 characters is truncated and no `description`/`specs`/`images`/`admin_notes`/`reserve_price_usd` key appears. `tests/unit/security-mfa.test.ts`: `adminAccessDecision` for all combinations including a stale TOTP proof; `MfaPanel` decision helper offers enrolment only when there is no verified factor.

### Problem 14. Google can index the preview, including fictional listings marked InStock

**Wrong.** `app/robots.ts:4-15` allows everything; no page-level noindex; the sitemap includes showcase listings (`lib/data.ts:178-189`); the listing page emits Product/Offer `InStock` with a price for showcase lots (`app/(site)/listing/[slug]/page.tsx:69-88`).

**Fix [D].** `NEXT_PUBLIC_ALLOW_INDEXING` (exactly `true` to allow; anything else, including unset, blocks). Blocked: `robots.ts` returns `User-agent: * / Disallow: /` with no sitemap line; the root layout metadata sets `robots: { index: false, follow: false, googleBot: { index: false, follow: false } }`; `sitemap.ts` returns only `/`. Allowed: current robots rules plus `/invoice`, `/admin-mfa` disallowed; sitemap excludes showcase listings. Always: listing pages for showcase lots set `robots: { index: false, follow: true }`; `listingStructuredData` returns `null` for showcase lots and only emits an Offer with `InStock` for non-showcase, non-auction listings with a public price. [C] `next.config.mjs` adds `X-Robots-Tag: noindex, nofollow` to every response when indexing is blocked; it cannot import `lib/seo.ts`, so it repeats the exact check `process.env.NEXT_PUBLIC_ALLOW_INDEXING === 'true'` with a comment pointing to `isIndexingAllowed`.

**Tests.** `tests/unit/reliability-seo.test.ts`: `isIndexingAllowed` true only for `'true'`; `robotsConfig(false)` disallows `/` and has no sitemap; `robotsConfig(true)` disallows `/admin`, `/invoice`; `listingStructuredData` is `null` for a showcase listing, has no `offers` for an auction or price-on-request listing, and has `InStock` for a normal direct-buy listing.

### Problem 15. When the database is paused or failing, the site shows an empty shop and normal "not found" pages

**Wrong.** Every reader in `lib/data.ts` turns a query error into an empty list or `null` (`:84-88, 103-104, 119-120, 134-135, 147-148, 159-160, 187-188, 195-198`), so the home page shows no listings, real listings answer 404 through `notFound()`, and ISR caches that state. Nobody is told.

**Fix [D].**
- `DataUnavailableError` (with `digest = 'RL_DATA_UNAVAILABLE'`). The critical readers **throw** it on a query error: `getListings`, `getFeaturedListings`, `getLiveAuctions`, `getClosedAuctions`, `getListingBySlug`, `getListingsByIds`, `getSitemapListings`, `getVerticalCounts`. Optional readers keep returning empty and log: `getRelatedListings`, `getSponsorFor`, `getSponsorReport`. A missing Supabase configuration keeps today's empty behaviour for local development, and `/api/health` reports it as `not_configured` with 503.
- Effect (INFERRED from Next.js 15.5 source, `app-render.js`): during ISR revalidation a thrown error keeps the last good page in the cache; on a dynamic render the error boundary renders and the response status is 500. Next.js App Router cannot send 503 from a page; 503 with `Retry-After: 120` is sent by the data route handlers (`/api/health`, `/api/listings`, `/api/stays/enquiry`, `/api/leads` via `submitLead`'s 503). `app/error.tsx` and `app/global-error.tsx` show the outage text in 2.11 when `error.digest` starts with `RL_DATA_UNAVAILABLE`. `generateStaticParams` on the listing page catches the error and returns `[]`; `/`, `/auctions` and the sitemap still fail the build while the database is down, by design (0.1).
- Alert: `notifyOutage(scope, detail)` is called **only** by `/api/health` when the status is `down`, after the response is prepared (`after()`), never during page rendering. It sends at most one email per 60 minutes per server instance to `ALERT_EMAIL` (default `ADMIN_EMAIL`, then the concierge address), never throws, and sends with `template: 'ops_alert'`, for which `sendEmail` skips the `email_log` write (the database is the thing that is down). The external monitor on `/api/health` every 15 minutes is the primary alert (documented).

**Tests.** `tests/unit/reliability-data.test.ts` (mock `@/lib/supabase/public`): a query error makes `getListings` and `getListingBySlug` reject with `DataUnavailableError` whose `digest` is `RL_DATA_UNAVAILABLE`; a real "no row" returns `null`; `getSponsorFor` returns `null` on error; creating a `DataUnavailableError` sends no email; `notifyOutage` sends one email for two calls within 60 minutes and does not attempt an `email_log` insert.

### Problem 16. No health check and no record of emails sent; no backups note

**Wrong.** No health endpoint; `sendEmail` is fire-and-forget and, without Resend, prints the whole message, including buyers' names, emails, phones and messages, to the server log (`lib/email.ts:34-41`); nothing is stored. No backup or restore notes.

**Fix.**
- [A] Tables `email_log` and `cron_runs`; functions `health_check()` (anon), `app_schema_version()`, `app_lockdown_applied()`, `cron_try_begin`, `cron_finish`, `prune_operational_data()` with the retention in 2.2.21.
- [D] `GET /api/health` (2.4): `Cache-Control: no-store`; runs `health_check` with the public (anon) client with a 3-second timeout. **Public body** has only `status`, `time`, `database.ok`, `schema.ok`. The full body (latency, error kind, schema versions, lockdown, cron, configuration flags) is returned only with `Authorization: Bearer ${CRON_SECRET}` (constant-time compare, `isCronAuthorised` from B). 200 when the database answers and the schema version matches, otherwise 503 with `Retry-After: 120`. `sendEmail` writes one `email_log` row per message except `ops_alert`, best effort with the service client, never throwing; the console fallback prints only template, recipient and subject. `docs/OPERATIONS-PHASE1.md`: deploy order and rollback (0.1), environment variables, cron and the external 15-minute caller, health monitor, reading `email_log`, `audit_log`, `cron_runs`, `/admin` attention lists, what to do if the database pauses, MFA enrolment and recovery, backups (Supabase daily backups and retention on the chosen plan: UNKNOWN until the account owner checks; a weekly `pg_dump` from the home server with the connection string kept outside the repository; a monthly restore drill into the private local Supabase; Cloudinary media are not in the database backup), and the owner checklist (section 6).
- [D] `app/(site)/privacy/page.tsx`: stay enquiries are shared with the operator we pass them to; `email_log` (recipient, subject, status; no body) is kept 13 months and `audit_log` 6 years (both flagged for solicitor review in `docs/OPERATIONS-PHASE1.md`).

**Tests.** `tests/sql/60_ops.sql`: `health_check()` callable by `anon`, returns `ok = true`, `schema_version = '20261123000000'` and `lockdown = true` (final state); `anon`/`authenticated` cannot select or insert `email_log` or `cron_runs`; admin aal2 can select `email_log`; `prune_operational_data()` deletes `rate_limits` older than 2 days, `email_log` older than 395 days and `audit_log` older than 2192 days and keeps recent ones; `cron_try_begin('t', 10)` returns an id, a second call returns null, after `cron_finish` a third returns an id. `tests/unit/reliability-health.test.ts`: `buildHealthReport` gives 200/`ok` when all is well, 503/`down` on database error, timeout, not configured or schema mismatch, `degraded` (200) when the last successful cron run is older than 26 hours or `lockdown` is false; the public body has exactly the keys `status, time, checks.database.ok, checks.schema.ok`; the full body only with the right Bearer token. `tests/unit/reliability-email.test.ts`: without `RESEND_API_KEY`, the console output contains the subject but not the body text; a log row with status `logged_only` is attempted; a failing log insert does not make `sendEmail` throw; `ops_alert` attempts no log row.

### New feature. "Villas, chalets and cottages" enquiry page (Stays)

**Rules (from the 22 Nov plan, sections 3, 7, 8).** Enquiry only: no instant booking, no price taken, no basket. One subject per enquiry: one property type, one destination, one date range, one party. Accommodation only: no lift passes, ski hire, transfers, flights, cars, yachts or other extras in the same enquiry. The operator signs the contract with the guest and takes all payment and damage deposits; we never hold guest money. Disclose that we may receive a commission. Nothing on the page may look like a checkout. **No cross-selling**: the `/stays` page content and the stays emails contain no sponsor banner, no `AffiliateBox`, no related listings and no links to charter, cars, yachts or other services (the site header and footer navigation are unchanged and allowed).

**Fix.**
- [A] Add `stay_enquiry` to the `leads.lead_type` check. In `leads_before_insert`, for `stay_enquiry`: `listing_id` must be null; metadata keys must be a subset of `stay_type, destination, arrival, departure, adults, children, budget_gbp_per_week, flexible_dates, source`; `stay_type` must be `villa`, `chalet` or `cottage`; `destination` must be 2-120 characters; otherwise raise `'A stay enquiry covers one property and one stay only'` (errcode `22023`). This runs for every caller, so a signed-in user calling `create_lead` directly cannot bypass it. `types/index.ts`: add `'stay_enquiry'` to `LeadType`.
- [B] `lib/constants.ts`: `LEAD_TYPE_LABELS.stay_enquiry = 'Stay enquiry'`. Terms section 7 (B owns the terms page): add the stays paragraph in 2.11.
- [C] `/api/leads` refuses `stay_enquiry` with 400 "Please use the stays enquiry form."
- [D] Page `app/(site)/stays/page.tsx` (route `/stays`, title "Villas, chalets and cottages", canonical `/stays`, in the sitemap when indexing is allowed, footer link "Villas, chalets and cottages"). Existing classes and the existing `LeadForm` (new optional prop `endpoint`, default `/api/leads`). Content: a short introduction in plain words; three short paragraphs (villas, chalets, cottages) with no stock slogans; a "How a stay enquiry works" plain list and the notice box, wording in 2.11. Form fields (local `ConciergeField[]`, no change to `lib/concierge.ts`): stay type (select: Villa, Chalet, Cottage; required), destination (text, required), arrival and departure (date, required), adults (number, required), children (number), budget per week in GBP (number), flexible dates (select: No, Yes), message, then name, email, phone (the LeadForm defaults). `parseStayEnquiry` lower-cases the stay type, maps flexible dates `Yes`/`yes`/`true`/`on` to `true` and anything else to `false`, and parses the numbers from strings. Route `POST /api/stays/enquiry` validates, applies the stays rate limits, registers with `submitLead(input, (await getWriteClient())?.client)`, calls `sendLeadEmails(receipt, context, { confirmToBuyer: false })` for the admin notification and sends the buyer `stayEnquiryConfirmationEmail` (template `stay_enquiry_confirmation`, 2.11) directly with `sendEmail` (the generic confirmation promises terms we arrange, which is untrue for stays), at most 3 per address per 24 hours (`confirm:email:{email}`), and returns the same JSON as `/api/leads`.

**Tests.** `tests/unit/reliability-stays.test.ts`: `parseStayEnquiry` accepts a valid chalet enquiry (including `stay_type: 'Chalet'` and `flexible_dates: 'Yes'`); rejects a missing or unknown stay type; a past arrival; departure not after arrival; more than 60 nights; arrival more than 2 years ahead; 0 adults or more than 30; a negative budget; any extra metadata key (for example `flight`, `car_hire`, `ski_pass`, `transfer`, `yacht`, `amount`, `payment`); returns metadata with exactly the whitelisted keys and `lead_type 'stay_enquiry'`, `listingId null`; `stayEnquiryConfirmationEmail` contains the notice text and no link other than the site home and contact page. SQL `tests/sql/60_ops.sql`: a `stay_enquiry` lead with an extra metadata key or a `listing_id` is refused; a valid one is accepted with `lead_fee_tier_gbp = 0`.

---

## 2. Contracts (exact names; builders code against these)

### 2.1 Migrations and schema

- **Files** (owner A): `supabase/migrations/20261123000000_phase1.sql` (additive), `supabase/migrations/20261123000100_phase1_lockdown.sql`, `supabase/rollback/20261123000100_phase1_lockdown_rollback.sql` (not applied by the test script's migration step; see 0.1). Content split as in 0.1.
- **Idempotent**: each file can run twice (`create table if not exists`, `add column if not exists`, `create or replace function`, `drop trigger/policy if exists` then create, `drop constraint if exists` then add, `create index if not exists`, `create sequence if not exists`, the back-fill only touches lots with `auction_closed_at is null`).
- **`supabase/schema.sql` contains the final state** (additive plus lockdown) for fresh installs, stays re-runnable on a fresh **and** an upgraded database (0, rule 9), and carries the same back-fill call (a no-op on a fresh database). A chooses the layout (edit in place plus a "Phase 1 converge" block is recommended).
- **Privileges**: Supabase grants new tables and functions to `anon` and `authenticated` by default. So the additive file and `schema.sql` end with the **complete** privilege block (section 6 of `schema.sql`), extended for the new objects: `revoke all` on every table from `anon, authenticated`; `grant all` on every table to `service_role` (except `audit_log`: `select, insert`); the column and table grants below; `revoke execute on all functions in schema public from public, anon, authenticated`; then every function grant explicitly. In the additive file the old anonymous grants are re-granted unchanged; the lockdown file then revokes them. RLS enabled on every new table. Internal helper functions A creates (for example a shared close decision) get **no** API grants.
- **Back-fill** (additive file, after the functions exist): `select public.backfill_auction_results(now());` closes every auction with `auction_end_time <= p_cutover and auction_closed_at is null` using the same decision as `close_auction` with premium rate `0.06`, VAT rate `0`, payment days `7`; sets `winner_notified_at = admin_notified_at = now()` on every back-filled result (no email is ever sent for them); sets `status = 'paid'`, `paid_at`, `payment_id` where a `payments` row with `kind = 'auction_settlement'`, that `listing_id` and `status = 'paid'` exists. Back-filled lots still `awaiting_payment` appear in `/admin` (overdue after 7 days), where the admin marks them paid or cancelled.
- **dblink** for `80_concurrency.sql`: the test runs `create extension if not exists dblink` and connects to the same database (`dbname=postgres user=postgres`, password and host as the local stack needs). dblink sessions cannot see uncommitted data, so this one file commits its fixtures (all ids and emails prefixed `cc-test-`) and deletes them at the end, including on failure paths it can catch. If `dblink` is not available on the private stack, A stops and reports it; it is not silently skipped.
- **Version markers**: `public.app_schema_version() returns text language sql immutable` returning `'20261123000000'`; `public.app_lockdown_applied() returns boolean language sql immutable` (`false` in the additive file, `true` in the lockdown file and `schema.sql`); both execute: anon, authenticated, service_role.
- **Error codes**: `PT409` reserved by someone else (detail = ISO 8601 `reserved_until`, or empty when the hold has no end), `PT410` sold or already settled, `PT429` too many requests, `42501` not allowed, `22023` invalid input. Messages are written for buyers in British English.
- Each migration file ends with `notify pgrst, 'reload schema';`. Neither deletes or rewrites existing rows except: the back-fill inserts results and sets `auction_closed_at`; the lockdown drops two policies; one check constraint is replaced.

### 2.2 Database objects

All functions: `set search_path = ''`, schema-qualified names, `security definer` unless stated. "service" = `service_role` only. Lock order: section 0, rule 7.

**Tables**

2.2.1 `public.auction_results`
```
id               uuid primary key default gen_random_uuid()
listing_id       uuid unique references public.listings(id) on delete set null
listing_title    text not null                      -- snapshot
listing_slug     text                               -- snapshot
is_showcase      boolean not null default false     -- snapshot
outcome          text not null check (outcome in ('sold','reserve_not_met','no_bids','void'))
status           text not null check (status in ('awaiting_payment','paid','reserve_not_met','no_bids','cancelled'))
winner_id        uuid references public.profiles(id) on delete set null
winner_email     text                               -- snapshot at close
winner_name      text                               -- snapshot of profiles.full_name at close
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
backfilled       boolean not null default false
winner_notified_at timestamptz                      -- winner email sent (claimed), or nothing to send
admin_notified_at  timestamptz                      -- included in an admin summary email
paid_at          timestamptz
payment_id       uuid references public.payments(id) on delete set null
status_note      text check (status_note is null or char_length(status_note) <= 500)
```
`void` → status `cancelled`; `no_bids` → `no_bids`; `reserve_not_met` → `reserve_not_met`; `sold` → `awaiting_payment`. At close, `winner_notified_at = now()` for `void` and `no_bids` (nothing to send). Sequence `public.invoice_number_seq`; number `'RLI-' || to_char(now(),'YYYY') || '-' || lpad(nextval(...)::text, 5, '0')`. RLS: select for `winner_id = auth.uid() or is_admin()`. Grants: `select` to authenticated; nothing to anon.

2.2.2 `public.listing_holds`
```
id                 uuid primary key default gen_random_uuid()
listing_id         uuid not null references public.listings(id) on delete cascade
kind               text not null check (kind in ('direct_buy','hold_deposit','auction_settlement'))
status             text not null default 'active' check (status in ('active','released','converted'))
buyer_email        text not null                    -- stored lower-case
buyer_id           uuid references public.profiles(id) on delete set null
stripe_session_id  text unique
expires_at         timestamptz                      -- null only while a bank transfer is pending
deposit_paid_at    timestamptz
payment_pending_at timestamptz
created_at         timestamptz not null default now()
released_at        timestamptz
converted_at       timestamptz
unique index listing_holds_one_active on (listing_id) where status = 'active'
unique index listing_holds_one_sale   on (listing_id) where status = 'converted' and kind in ('direct_buy','auction_settlement')
```
RLS on; select policy admin only; grant `select` to authenticated (the policy limits it to admins).

2.2.3 `public.stripe_events`: `id text primary key, type text not null, claimed_at timestamptz, processed_at timestamptz, attempts int not null default 1, last_error text check (last_error is null or char_length(last_error) <= 1000), created_at timestamptz not null default now()`. Service only.

2.2.4 `public.rate_limits`: `bucket text primary key check (char_length(bucket) <= 200), window_start timestamptz not null default now(), hits int not null default 0`. Service only.

2.2.5 `public.audit_log`
```
id          bigint generated always as identity primary key
created_at  timestamptz not null default now()
actor_id    uuid                 -- no foreign key: the record outlives the account
actor_email text
actor_role  text not null check (actor_role in ('admin','dealer','buyer','system'))
action      text not null check (action ~ '^[a-z0-9_.:-]{2,80}$')   -- '<table>.<insert|update|delete>' or app events such as 'admin.mfa_verified'
target_type text check (target_type is null or char_length(target_type) <= 60)
target_id   text check (target_id is null or char_length(target_id) <= 120)
details     jsonb not null default '{}' check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192)
index on (created_at desc)
```
RLS: select for `is_admin()`. Grants: `select` to authenticated; `select, insert` to service_role; no update or delete for any API role. Written by `audit_row_change` and `log_admin_action` only; deleted only by `prune_operational_data` (retention).

**What `audit_row_change` records** (actor = signed-in user, role from `profiles`, else `system`):

| Table | Operations | When | Columns allowed in `old`/`new` |
|---|---|---|---|
| `profiles` | UPDATE | always, when `role` or `is_verified_buyer` changes | `role, is_verified_buyer` |
| `dealers` | INSERT, UPDATE, DELETE | a signed-in user made the change | `status, subscription_tier, is_verified, is_showcase, company_name, slug, vertical_focus` |
| `listings` | INSERT, UPDATE, DELETE | a signed-in user made the change and it is not an internal bid write | `moderation_status, sale_mode, title, slug, dealer_id, price_usd, price_on_request, deposit_amount_usd, hold_period_days, auction_end_time, starting_bid_usd, is_featured, is_showcase` |
| `leads` | UPDATE, DELETE (never INSERT) | a signed-in user made the change | `admin_status, dealer_id, listing_id, lead_type, forwarded_at` |
| `referral_deals` | INSERT, UPDATE, DELETE | a signed-in user made the change | `status, deal_type, dealer_id, lead_id, sale_price_usd, gross_commission_usd, referral_share_rate, referral_payout_usd, lead_fee_gbp, closed_at, paid_at` |
| `sponsors` | INSERT, UPDATE, DELETE | a signed-in user made the change | `name, slug, is_active, starts_at, ends_at, monthly_fee_gbp, target_url` |
| `payments` | INSERT, UPDATE | always | `status, kind, listing_id, amount_total, currency, needs_attention, hold_id` |
| `auction_results` | INSERT, UPDATE | always | `outcome, status, winner_id, total_usd, invoice_number, paid_at, status_note` |

`details` = `{"changed": [every changed column name], "old": {allowed changed columns}, "new": {allowed changed columns}}` (INSERT: `new` only; DELETE: `old` only). Text values are cut to 200 characters. Never included: `description, specs, images, search_tsv, deal_room_docs, admin_notes, reserve_price_usd, metadata`, and any name, email, phone or message column. The trigger body is wrapped in `begin … exception when others then raise warning …; end`: the audit never fails the parent write. If the row would still exceed the size check, only `{"changed": […]}` is stored.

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

2.2.7 `public.cron_runs`: `id bigint generated always as identity primary key, job text not null check (char_length(job) <= 60), started_at timestamptz not null default now(), lease_until timestamptz, finished_at timestamptz, ok boolean, details jsonb not null default '{}'`; index on `(job, started_at desc)`. RLS: select for `is_admin()`; all to service_role.

**New columns**

2.2.8 `public.listings`: `hold_period_days int not null default 7 check (hold_period_days between 1 and 60)`; `auction_closed_at timestamptz`. Both **added to the public `select` column grant** for anon and authenticated.
2.2.9 `public.payments`: `needs_attention text check (needs_attention is null or char_length(needs_attention) <= 120)`; `hold_id uuid references public.listing_holds(id) on delete set null`; `notified_status text`; `attention_notified_at timestamptz`. Values of `needs_attention`: `double_sale_refund_required`.
2.2.10 `public.leads.lead_type`: check constraint `leads_lead_type_check` replaced to add `'stay_enquiry'`.

**Functions**

| # | Signature | Returns | Execute |
|---|---|---|---|
| 2.2.11 | `request_aal()` (stable, invoker) | `text` (`'aal1'`, `'aal2'` or null, from `request.jwt.claims`) | anon, authenticated, service |
| | `is_admin()` (changed in the lockdown file) | `boolean`: role admin **and** `request_aal() = 'aal2'` (additive file: role only, as today) | anon, authenticated, service |
| 2.2.12 | `my_bids()` (changed) | `jsonb` array of `MyBid` (2.3): existing fields plus `is_showcase, has_reserve, reserve_met, ended, closed, status, invoice_number, payment_status, payment_due_at`. `status` in `'leading','outbid','won','reserve_not_met','lost','void'`; rules in problem 5; `invoice_number`, `payment_status` (`'awaiting_payment'\|'paid'`) and `payment_due_at` only for the winner of a sold, closed lot | authenticated, service |
| 2.2.13 | `auction_state(p_listing_id uuid)` (changed) | adds `ended bool` (database clock), `closed bool, outcome text\|null, is_showcase bool, i_am_winner bool`, and for the winner only (else null): `invoice_number, settlement_status, premium_usd, vat_usd, total_usd, payment_due_at`. Returns the state for any listing with a result row even if no longer approved (so the winner can settle) | anon, authenticated, service |
| 2.2.14 | `close_auction(p_listing_id uuid, p_premium_rate numeric, p_vat_rate numeric, p_payment_days int)` | `jsonb` ClosedLot, or null if not an auction or not ended after the re-check (problem 1) | service |
| | `close_due_auctions(p_premium_rate numeric, p_vat_rate numeric, p_payment_days int, p_limit int default 50)` | `jsonb` array of ClosedLot closed by this call (any moderation status; `for update skip locked`, oldest end first) | service |
| | `pending_auction_notifications(p_limit int default 50)` | `jsonb` array of `PendingNotice` (2.3): results with `winner_notified_at is null` (sold or reserve_not_met with a winner) or `admin_notified_at is null`, oldest first | service |
| | `backfill_auction_results(p_cutover timestamptz)` | `int` lots back-filled (2.1) | service |
| | `admin_set_auction_result_status(p_result_id uuid, p_status text, p_note text)` | `jsonb` ClosedLot. `p_status` in `paid, cancelled`; allowed from `awaiting_payment` or `reserve_not_met`, else `22023`; note 3-500 characters; `paid` sets `paid_at` and archives the listing (internal write, appends to `admin_notes`); `42501` unless `is_admin()`; also writes `log_admin_action('auction_results.status_set', …)` | authenticated, service |
| 2.2.15 | `my_invoice(p_invoice_number text)` | `jsonb` Invoice (2.3) or null unless the caller is the winner or an admin | authenticated, service (anon: permission denied) |
| 2.2.16 | `reserve_listing(p_listing_id uuid, p_kind text, p_buyer_email text, p_buyer_id uuid default null, p_minutes int default 40)` | `jsonb ReserveResult {hold_id, expires_at, created_at, existing bool, stripe_session_id text\|null}`. Kind ↔ `sale_mode`: `direct_buy`↔`direct_buy`, `hold_deposit`↔`hold_deposit`, `auction_settlement`↔`timed_auction`, else `22023`. `direct_buy`/`hold_deposit`: listing must be `approved` (`22023` "This listing is no longer available."). `auction_settlement`: requires an `auction_results` row with `status = 'awaiting_payment'` and `winner_id = p_buyer_id` (`42501` otherwise), whatever the moderation status. Same buyer (lower-cased email, and same `buyer_id` when the hold has one) and kind with an active hold → `existing = true`. Another buyer's active, unexpired hold → `PT409` (detail = its `expires_at`, empty when pending). A converted sale or `paid` result → `PT410`. Releases expired active holds of this listing first (not pending ones). For `direct_buy`/`hold_deposit`, another active hold for the same email on a different listing with `deposit_paid_at is null and payment_pending_at is null` → `PT429` (2.11). Catches `unique_violation` → `PT409` | service |
| | `attach_hold_session(p_hold_id uuid, p_session_id text, p_session_expires_at timestamptz)` | `boolean`: true when attached (`where status = 'active' and stripe_session_id is null`), then hold `expires_at = p_session_expires_at + interval '5 minutes'`; false otherwise (nothing changed) | service |
| | `release_listing_hold(p_hold_id uuid)` | `void` (active → released; no-op otherwise) | service |
| | `release_expired_holds()` | `int` released (active, `expires_at < now()`, `payment_pending_at is null`) | service |
| | `listing_availability(p_listing_id uuid)` (stable) | `jsonb ListingAvailability`: `sold` when a converted sale hold or a `paid` auction result exists; `reserved` when an active hold exists and (`expires_at > now()` or `payment_pending_at` is set), `reserved_until` = `expires_at` (null when pending); else `available` for approved listings; null for anything else | anon, authenticated, service |
| 2.2.17 | `payment_status_allowed(p_from text, p_to text)` (immutable, invoker) | `boolean` (problem 3) | service |
| | trigger `payments_status_guard` BEFORE UPDATE OF status ON payments (`payments_status_guard()`, invoker) | keeps `old.status` when not allowed | n/a |
| | `apply_checkout_session(p_session_id text, p_payment_intent_id text, p_outcome text, p_metadata jsonb, p_buyer_email text, p_amount_total numeric, p_currency text)` | `jsonb CheckoutApplyResult` (2.3). `p_outcome` in `paid, pending, failed, expired`. Reads `kind, listing_id, dealer_id, lead_reference, hold_id, tier` from `p_metadata` (uuids validated by pattern); unknown kind → `{ignored: true}`, nothing written. Steps in one transaction, in lock order: insert the payment `on conflict (stripe_session_id) do nothing`, `select … for update`, apply the transition rule (`changed`); only when `changed`: settlement rules below, lead `admin_status` (`new` for hold deposit, else `closed_won`, never touching `archived`), dealer `subscription_tier` for a paid `dealer_subscription` with tier `pro`/`elite`. Any error raises and rolls everything back | service |
| | `stripe_event_begin(p_event_id text, p_type text)` | `text`: `'done'` when `processed_at` is set; `'busy'` when `claimed_at > now() - interval '5 minutes'`; else claims (`claimed_at = now()`, `attempts + 1`) and returns `'process'` | service |
| | `stripe_event_finish(p_event_id text, p_ok boolean, p_error text default null)` | `void` (ok: `processed_at = now()`; not ok: `claimed_at = null, last_error` cut to 1000 characters) | service |
| | `claim_notification(p_target text, p_id uuid)` | `boolean`, atomic `update … returning`. `payment`: `notified_status = status` where it differs; `payment_attention`: `attention_notified_at = now()` where null and `needs_attention` is set; `auction_winner`: `winner_notified_at = now()` where null; `auction_admin`: `admin_notified_at = now()` where null. Other target → `22023` | service |
| | `release_notification(p_target text, p_id uuid)` | `void`: undoes the claim (sets the column back to null) so the next run or retry sends it | service |
| 2.2.18 | `rate_limit_hit(p_bucket text, p_limit int, p_window_seconds int)` | `boolean` (true = allowed). Fixed window, single atomic `insert … on conflict do update … returning`. Validates `p_limit >= 1`, `p_window_seconds between 1 and 86400`, bucket ≤ 200 chars | service (also called inside the definer functions) |
| | `cron_try_begin(p_job text, p_lease_minutes int default 10)` | `bigint` run id, or null when a run of that job has `finished_at is null and lease_until > now()`; serialised with `pg_advisory_xact_lock(hashtext(p_job))` | service |
| | `cron_finish(p_run_id bigint, p_ok boolean, p_details jsonb default '{}')` | `void` | service |
| 2.2.19 | `log_admin_action(p_action text, p_target_type text default null, p_target_id text default null, p_details jsonb default '{}')` | `void`; `42501` unless `is_admin()` | authenticated, service |
| | `audit_row_change()` trigger function | `trigger` (2.2.5) | n/a |
| 2.2.20 | `admin_overview()` (changed) | adds `auctions_awaiting_payment, auctions_overdue, holds_active, payments_needing_attention, emails_failed_7d` | authenticated, service |
| | `admin_money_attention()` | `jsonb AdminMoneyAttention` (2.3) or null unless `is_admin()`: payments with `needs_attention`; active holds (with `bank_transfer_overdue = payment_pending_at < now() - 7 days`); results `awaiting_payment` (with `overdue = payment_due_at < now()`); at most 100 rows each, newest first | authenticated, service |
| 2.2.21 | `health_check()` (stable) | `jsonb {ok: true, schema_version text, lockdown boolean, db_time timestamptz, last_cron_success_at timestamptz\|null}` | anon, authenticated, service |
| | `app_schema_version()`, `app_lockdown_applied()` | 2.1 | anon, authenticated, service |
| | `prune_operational_data()` | `jsonb {rate_limits, stripe_events, cron_runs, email_log, audit_log}` deleted counts: `rate_limits` older than 2 days; processed `stripe_events` older than 180 days; `cron_runs` older than 90 days; `email_log` older than 395 days (13 months); `audit_log` older than 2192 days (6 years). Never touches `payments`, `auction_results`, `listing_holds` | service |
| 2.2.22 | `create_lead`, `unlock_deal_room`, `submit_dealer_application` (changed) | same signatures; per-user `PT429` for `authenticated`; listing must be approved for every caller (problem 10); `create_lead` returns `lead_fee_tier_gbp` only to privileged or admin callers, else 0; execute revoked from anon in the lockdown file | authenticated, service (anon until lockdown) |
| 2.2.23 | `auction_bids_before_insert()` (changed) | refuses showcase lots, closed lots (`auction_closed_at is not null`), lots whose end time `<= clock_timestamp()`, per-user `PT429` | n/a |
| 2.2.24 | `listings_guard()` (changed) | problem 4 rule; protects `auction_closed_at` | n/a |
| 2.2.25 | `leads_before_insert()` (changed) | `stay_enquiry` rules for every caller | n/a |

**Settlement rules inside `apply_checkout_session`** (when `changed`; kinds `direct_buy`, `hold_deposit`, `auction_settlement`). Find the hold by `stripe_session_id = p_session_id`, else by `id = metadata.hold_id` (signed by Stripe) for the same listing. "Other hold" = another hold of this listing that is `active`, or `converted` with a sale kind.
- **paid, `direct_buy`/`auction_settlement`**: hold `active` (or `released` with no other hold) → `converted`, `converted_at`; listing archived (internal write) with `admin_notes` appended `Sold through Stripe checkout {session} on {date}.` (never replaced); for `auction_settlement` the result → `paid`, `paid_at`, `payment_id`. Hold already `converted` by this session → nothing. Any other case (another buyer's active hold, or a converted sale by another session) → `conflict = true`, `payments.needs_attention = 'double_sale_refund_required'`, no listing change. No hold found (session created before Phase 1) → if a converted sale hold or paid result exists, conflict; else archive and append as above, and mark an `awaiting_payment` result `paid`. Never raises for these cases.
- **paid, `hold_deposit`**: hold `active` (or `released` with no other hold, then re-activated) → `deposit_paid_at = now()`, `expires_at = now() + hold_period_days`, `payment_pending_at = null`. Otherwise `conflict = true` with the same `needs_attention`.
- **pending** (bank transfer): hold `active` → `payment_pending_at = now()`, `expires_at = null` (released by `failed`/`expired`, by an admin, or automatically 14 days after `payment_pending_at`; amended 30 Nov 2026 after verification). Hold not active → no hold change.
- **failed / expired**: hold `active` with this session (or no session) → released.

### 2.3 Shared TypeScript types (`types/index.ts`, owner A)

```ts
export type LeadType = /* existing */ | 'stay_enquiry';
// Listing gains:
hold_period_days: number;
auction_closed_at: string | null;
// AuctionState gains:
ended: boolean; closed: boolean; outcome: AuctionOutcome | null; is_showcase: boolean; i_am_winner: boolean;
invoice_number: string | null; settlement_status: AuctionResultStatus | null;
premium_usd: number | null; vat_usd: number | null; total_usd: number | null; payment_due_at: string | null;

export type AuctionOutcome = 'sold' | 'reserve_not_met' | 'no_bids' | 'void';
export type AuctionResultStatus = 'awaiting_payment' | 'paid' | 'reserve_not_met' | 'no_bids' | 'cancelled';
export type MyBidStatus = 'leading' | 'outbid' | 'won' | 'reserve_not_met' | 'lost' | 'void';
export interface MyBid {
  listing_id: string; title: string; slug: string; image: string | null;
  current_highest_bid_usd: number; auction_end_time: string | null; my_highest_bid_usd: number;
  paddle: string; i_am_highest: boolean; is_showcase: boolean; has_reserve: boolean; reserve_met: boolean;
  ended: boolean; closed: boolean; status: MyBidStatus; invoice_number: string | null;
  payment_status: 'awaiting_payment' | 'paid' | null; payment_due_at: string | null;
}
export interface ClosedLot {
  result_id: string; listing_id: string | null; slug: string | null; title: string; is_showcase: boolean;
  outcome: AuctionOutcome; status: AuctionResultStatus; already_closed: boolean;
  winner_id: string | null; winner_email: string | null; winner_name: string | null; winner_paddle: string | null;
  hammer_price_usd: number; premium_rate: number; premium_usd: number; vat_rate: number; vat_usd: number; total_usd: number;
  invoice_number: string | null; payment_due_at: string | null; closed_at: string;
}
export interface PendingNotice extends ClosedLot { winner_notice_due: boolean; admin_notice_due: boolean; }
export interface Invoice {
  invoice_number: string; issued_at: string; payment_due_at: string; status: AuctionResultStatus;
  listing: { id: string | null; title: string; slug: string | null };
  buyer: { name: string | null; email: string | null; paddle: string | null };
  hammer_price_usd: number; premium_rate: number; premium_usd: number;
  vat_rate: number; vat_usd: number; total_usd: number; paid_at: string | null;
}
export interface ListingAvailability { status: 'available' | 'reserved' | 'sold'; reserved_until: string | null; }
export interface AvailabilityResponse extends ListingAvailability { fee_vat_rate: number; }
export type PaymentStatus = 'pending' | 'paid' | 'failed' | 'expired' | 'refunded';
export type StripeEventClaim = 'process' | 'done' | 'busy';
export interface ReserveResult { hold_id: string; expires_at: string | null; created_at: string; existing: boolean; stripe_session_id: string | null; }
export interface HoldSettlement { hold_id: string | null; status: 'active' | 'released' | 'converted' | null; conflict: boolean; }
export interface CheckoutApplyResult {
  ignored: boolean; payment_id: string | null; kind: string | null; listing_id: string | null; listing_title: string | null;
  previous_status: PaymentStatus | null; status: PaymentStatus | null; changed: boolean;
  hold: HoldSettlement | null; needs_attention: string | null;
}
export interface AdminMoneyAttention {
  payments: { id: string; stripe_session_id: string; kind: string; listing_title: string | null; amount_total: number; currency: string; needs_attention: string; created_at: string }[];
  holds: { id: string; listing_id: string; listing_title: string; kind: string; buyer_email: string; expires_at: string | null; deposit_paid_at: string | null; payment_pending_at: string | null; bank_transfer_overdue: boolean }[];
  results: { id: string; listing_title: string; invoice_number: string | null; winner_email: string | null; total_usd: number; payment_due_at: string | null; overdue: boolean; backfilled: boolean }[];
}
```

**Rounding (SQL and TS must match):** `premium_usd = round(hammer * premium_rate, 2)`, `vat_usd = round(premium_usd * vat_rate, 2)`, `total_usd = hammer + premium_usd + vat_usd`. Direct buy: `fee = round(price * fee_rate, 2)`, `vat = round(fee * vat_rate, 2)`. TS rounding: `Math.round((n + Number.EPSILON) * 100) / 100` (all amounts are positive). Stripe minor units: each USD line converted separately with `usdToMinor`.

### 2.4 API routes

| Route | Owner | Method / auth | Body / query | Responses |
|---|---|---|---|---|
| `/api/cron/close-auctions` | B | GET and POST; `Authorization: Bearer ${CRON_SECRET}` (constant-time compare) | none | 200 `{ok:true, closed, notified, released, pruned}` or `{ok:true, skipped:'busy'}`; 401 `{error:'Unauthorised.'}`; 503 `{error:'Cron is not configured.'}` (no secret or no service key) or `{error:'Database unavailable.'}`; always `no-store` |
| `/api/stripe/checkout` | B | POST, as today | as today | as today, plus 409 `{error, reserved_until}` (reserved), 409 `{error}` (being prepared, bank transfer awaited), 410 `{error}`, 429 (`PT429` or `hold:ip`), 200 `{url, reference, resumed?: true}` |
| `/api/stripe/webhook` | B | POST, Stripe signature | raw | as today, plus 200 `{received:true, duplicate:true}` for `done`, 409 `{error:'Event is being processed.'}` for `busy` |
| `/api/stripe/availability` | B | GET, public | `?listing_id=uuid` | 200 `AvailabilityResponse` (`no-store`); 400 invalid id; 404 `{error:'Listing not found.'}` when the RPC returns null; 503 database unavailable |
| `/api/bids` | B | GET/POST as today | as today | state has the new fields; GET performs lazy close; 429 on `PT429`; known bidder messages 422 as today |
| `/api/bids/verification` | B | as today | as today | persistent limit |
| `/api/leads`, `/api/deal-room`, `/api/dealers/apply`, `/api/sponsor-events`, `/api/sponsor/click` | C | as today | as today | persistent limits; `/api/leads`: `stay_enquiry` → 400; `submitLead` 429/400/503 mapping (problem 10) |
| `/api/health` | D | GET, public; full report with `Authorization: Bearer ${CRON_SECRET}` | none | 200 or 503 (`Retry-After: 120`); public body `{status:'ok'\|'degraded'\|'down', time, checks:{database:{ok}, schema:{ok}}}`; full body adds `database.latency_ms, database.error?: 'not_configured'\|'timeout'\|'query_failed'`, `schema:{ok, expected, actual, lockdown}`, `cron:{last_success_at, ok:boolean\|null}`, `config:{stripe, email, service_key, cron_secret, indexing_allowed, vat_enabled, company_details}` (booleans) |
| `/api/stays/enquiry` | D | POST, public | `{lead_type:'stay_enquiry', name, email, phone?, message?, metadata:{stay_type, destination, arrival, departure, adults, children?, budget_gbp_per_week?, flexible_dates?, source:'stays'}, website?}` (honeypot `website`) | 200 `{receipt:{id, reference, protection_expires_at, lead_fee_tier_gbp:0, dealer_name:null, dealer_whatsapp:null}, whatsapp_url:null}`; 400 `{error}`; 429; 503 |

**Pages:** `/invoice/[number]` (B; `force-dynamic`, `robots noindex`; signed-in winner or admin via `my_invoice`, else `notFound()`; shows the seller block, the frozen amounts, the deadline, the VAT line only when `vat_rate > 0`, the currency sentence when the charge currency is not USD, and a "Pay now" button that posts `auction_settlement` to checkout while `status = 'awaiting_payment'`), `/admin-mfa` (C), `/admin/audit` and `/admin/emails` (C), the attention panel and result buttons on `/admin` (C), `/stays` (D).

### 2.5 Environment variables (all added to `.env.example` by D, with one-line comments)

| Name | Used by | Meaning | Default |
|---|---|---|---|
| `CRON_SECRET` | B, D | Bearer token for `/api/cron/close-auctions` and the full `/api/health` report; random, at least 32 characters. Vercel sends it automatically to its own crons | unset → cron answers 503, health gives the public body only |
| `BUYER_FEE_VAT_RATE` | B | VAT rate on the Buyer's Service Fee and Winning Bidder Premium, decimal 0-0.25 | `0` (off) |
| `COMPANY_VAT_NUMBER` | B | VAT number on invoices (`GB` + 9 or 12 digits); VAT is charged only when it is valid and the rate is above 0 | unset |
| `COMPANY_LEGAL_NAME` | B | Seller's registered company name on invoices | unset (not shown) |
| `COMPANY_NUMBER` | B | Companies House number on invoices | unset (not shown) |
| `COMPANY_REGISTERED_OFFICE` | B | Registered office or service address on invoices, one line; never a home address | unset (not shown) |
| `NEXT_PUBLIC_ALLOW_INDEXING` | D, C | `true` lets search engines index the site; anything else blocks | unset (blocked) |
| `ALERT_EMAIL` | D | Where outage alerts go | `ADMIN_EMAIL`, then the concierge address |

No other new variables. Existing ones are unchanged.

### 2.6 Schedule (`vercel.json`, owner B)

```json
{ "crons": [{ "path": "/api/cron/close-auctions", "schedule": "0 7 * * *" }] }
```
The daily schedule is safe on every Vercel plan; a more frequent schedule fails the deployment on the Hobby plan (INFERRED from Vercel's published plan limits). The 15-minute call comes from the external caller (the home-server crontab with the secret, documented by D). Change to `"*/15 * * * *"` only after the account owner confirms the Pro plan, and then remove the external caller (the run lock makes overlap harmless either way). Lazy close means winners can pay as soon as a lot ends; only the emails wait for the next run.

### 2.7 TypeScript functions in `lib/`

**C, `lib/rate-limit.ts`**
```ts
export function rateLimit(key: string, limit: number, windowMs: number): boolean;            // unchanged, in-memory fallback
export function rateLimitBucket(key: string): string;                                        // 'rl:' + sha256(key) hex, first 40 chars
export async function checkRateLimit(key: string, max: number, windowSeconds: number): Promise<boolean>;
export function clientIp(request: Request): string;                                          // header order in problem 10
export function visitorCountry(request: Request): string;                                    // unchanged
```
**C, `lib/supabase/actor.ts`** (new): `export async function getWriteClient(): Promise<{ client: SupabaseClient; userId: string | null } | null>`.
**C, `lib/leads.ts`**: `submitLead(input, client?)` unchanged signature; when `client` is omitted it uses `getWriteClient()`; error mapping in problem 10.
**C, `lib/auth.ts`**
```ts
export function safeNextPath(value: string | null | undefined, fallback?: string): string;
export type AdminAccess = 'sign-in' | 'deny' | 'mfa' | 'allow';
export const MFA_MAX_AGE_SECONDS = 12 * 60 * 60;
export function adminAccessDecision(input: { signedIn: boolean; role: string | null; aal: 'aal1' | 'aal2' | null; totpVerifiedAt: number | null; nowSeconds: number }): AdminAccess;
export async function getAssuranceLevel(supabase: SupabaseClient): Promise<{ aal: 'aal1' | 'aal2' | null; totpVerifiedAt: number | null }>;
export async function requireAdmin(nextPath?: string): Promise<SessionContext>;      // aal2 and fresh TOTP, else redirect('/admin-mfa?next=…')
export async function requireAdminRole(nextPath?: string): Promise<SessionContext>;  // role admin, any aal (for /admin-mfa only)
```
**C, `lib/audit.ts`** (new): `export async function logAdminAction(supabase: SupabaseClient, action: string, target?: { type: string; id: string }, details?: Record<string, unknown>): Promise<void>` (never throws).
**C, `lib/email-security.ts`** (new): `export function mfaFactorAddedEmail(p: { adminEmail: string; at: Date }): EmailMessage` (template `mfa_factor_added`).
**C, `app/(site)/account/bid-status.ts`** (new): `export function bidStatusLabel(bid: Pick<MyBid, 'status' | 'is_showcase' | 'invoice_number' | 'payment_status' | 'payment_due_at'>): { label: string; tone: 'green' | 'red' | 'neutral'; note?: string }`.

**B, `lib/constants.ts`**: `FEES` adds `auctionPaymentDays: 7`, `checkoutSessionMinutes: 35`, `checkoutHoldMinutes: 40`, `holdPreparingSeconds: 120`, `bankTransferAttentionDays: 7`; `LEAD_TYPE_LABELS.stay_enquiry = 'Stay enquiry'`.
**B, `lib/stripe.ts`**: `createCheckoutSession` sets `expires_at = Math.floor(Date.now() / 1000) + FEES.checkoutSessionMinutes * 60` immediately before **each** `sessions.create` attempt (after any customer lookup, and again on a retry) when the caller passes `expiresInMinutes`; returns the session (whose `expires_at` the caller passes to `attach_hold_session`).
**B, `lib/money.ts`** (new)
```ts
export function parseVatRate(raw: string | undefined): number;
export function isValidVatNumber(raw: string | undefined): boolean;
export function buyerFeeVatRate(): number;                 // 0 unless BUYER_FEE_VAT_RATE > 0 and COMPANY_VAT_NUMBER valid
export function roundUsd(amount: number): number;
export function directBuyAmounts(priceUsd: number, feeRate: number, vatRate: number): { baseUsd: number; feeUsd: number; vatUsd: number; totalUsd: number };
export function auctionInvoiceAmounts(hammerUsd: number, premiumRate: number, vatRate: number): { hammerUsd: number; premiumUsd: number; vatUsd: number; totalUsd: number };
export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean;
export function formatLondonTime(iso: string): string;     // e.g. '14:05 on 23 November 2026', Europe/London
```
**B, `lib/cron.ts`** (new): `export function isCronAuthorised(authorization: string | null, secret: string | undefined): boolean`.
**B, `lib/auction-close.ts`** (new):
```ts
export function closeAuctionArgs(): { p_premium_rate: number; p_vat_rate: number; p_payment_days: number };   // the ONLY source of close arguments (cron, /api/bids, checkout)
export async function runCloseAuctions(deps: {
  db: Pick<SupabaseClient, 'rpc'>;          // pass the client itself, never a detached method
  send: (m: EmailMessage) => Promise<EmailResult>;
  now?: () => Date;
}): Promise<{ closed: number; notified: number; released: number; pruned: unknown } | { skipped: 'busy' }>;
```
**B, `lib/checkout-holds.ts`** (new): `export async function startHeldCheckout(deps, input): Promise<NextResponse-shaped result>` implementing 2.8 with injected `db`, `stripe`, `register`, `rateLimit` so `money-checkout.test.ts` can drive it.
**B, `lib/stripe-webhook.ts`** (new): `export async function handleStripeEvent(event: Stripe.Event, deps: { db: Pick<SupabaseClient, 'rpc' | 'from'>; send: (m: EmailMessage) => Promise<EmailResult> }): Promise<{ httpStatus: 200 | 409 | 500; body: Record<string, unknown> }>` and `export function holdErrorResponse(error: { code?: string; message: string; details?: string | null }): { status: 409 | 410 | 429 | 500; body: { error: string; reserved_until?: string } }`.
**B, `lib/email-money.ts`** (new): `auctionWonEmail(lot: ClosedLot)`, `auctionReserveNotMetEmail(lot: ClosedLot)`, `auctionAdminSummaryEmail(lots: ClosedLot[])`, `paymentConflictEmail(p: { sessionId: string; listingTitle: string | null; amount: string; buyerEmail: string | null })`, each returning `EmailMessage` with `template` and `related` set.

**D, `lib/data.ts`**
```ts
export const DATA_UNAVAILABLE_DIGEST = 'RL_DATA_UNAVAILABLE';
export class DataUnavailableError extends Error { readonly digest: string; readonly scope: string; constructor(scope: string, cause?: unknown) }
export function isDataUnavailable(error: unknown): error is DataUnavailableError;
export const LISTING_COLUMNS: string;   // adds hold_period_days,auction_closed_at; must equal the anon column grant (db-schema.test.ts)
```
**D, `lib/seo.ts`** (new): `isIndexingAllowed(): boolean`; `robotsConfig(allowed: boolean, siteUrl: string): MetadataRoute.Robots`; `listingStructuredData(listing: Listing, siteUrl: string): Record<string, unknown> | null`.
**D, `lib/health.ts`** (new): `export const EXPECTED_SCHEMA_VERSION = '20261123000000'`; `export function buildHealthReport(input: {...; full: boolean}): { httpStatus: 200 | 503; body: HealthBody }`.
**D, `lib/alerts.ts`** (new): `export async function notifyOutage(scope: string, detail: string): Promise<void>`.
**D, `lib/email.ts`**: `EmailMessage` adds `template?: EmailTemplate; related?: { type: string; id: string }`; `export type EmailTemplate = 'lead_notification' | 'lead_confirmation' | 'registration_certificate' | 'dealer_application' | 'payment_notification' | 'auction_won' | 'auction_reserve_not_met' | 'auction_admin_summary' | 'payment_conflict' | 'stay_enquiry_confirmation' | 'mfa_factor_added' | 'ops_alert' | 'other'`; `stayEnquiryConfirmationEmail(...)`; `sendEmail` signature unchanged, logs to `email_log` except `ops_alert`; `EmailResult` exposes `ok: boolean`.
**D, `lib/stays.ts`** (new): `STAY_TYPES = ['villa','chalet','cottage'] as const`; `STAY_METADATA_KEYS` (the 9 keys, identical to the SQL whitelist); `parseStayEnquiry(body: Record<string, unknown>, today?: Date): { ok: true; input: LeadInput } | { ok: false; error: string }`.
**D, `components/forms/LeadForm.tsx`**: optional prop `endpoint?: string` (default `'/api/leads'`).

### 2.8 Checkout algorithm for `direct_buy`, `hold_deposit`, `auction_settlement` (B)

1. `checkRateLimit('checkout:ip:{ip}', 8, 60)` → 429.
2. Validate the body. `direct_buy`/`hold_deposit`: read the listing with `getPublicClient()` (approved only) and check `sale_mode` as today. `auction_settlement`: require sign-in (401 as today); call `close_auction` (service client, `closeAuctionArgs()`); read the caller's `auction_results` row for that listing with the **session** client (RLS: winner only); require `status = 'awaiting_payment'` (else 403 "Only the winning bidder can settle this lot." or the existing reserve/closed messages); amounts are the frozen `hammer_price_usd`, `premium_usd`, `vat_usd`; labels use `listing_title`.
3. Compute amounts (`directBuyAmounts` / frozen result) with `buyerFeeVatRate()`.
4. No Stripe → register the lead → off-line answer. **No hold.**
5. Convert to minor units; over `FEES.maxOnlineChargeMajor` → register the lead → off-line answer. **No hold.**
6. `reserve_listing(listing, kind, email, userId, FEES.checkoutHoldMinutes)`. Errors → `holdErrorResponse`.
7. If `existing`:
   - with a `stripe_session_id`: retrieve the session. `open` → `{url, reference: session.metadata.lead_reference, resumed: true}`. `complete` (bank transfer not yet paid) → 409 "bank transfer awaited", hold kept. `expired` → `release_listing_hold`, go back to 6 **once**.
   - without a session and `created_at` less than `FEES.holdPreparingSeconds` ago → 409 "being prepared".
   - without a session and older → release, go back to 6 once.
8. New hold (`existing = false`) and kind not `auction_settlement`: `checkRateLimit('hold:ip:{ip}', 3, 3600)` false → release, 429.
9. Register the lead with `getWriteClient()`; failure → release, return its error.
10. Create the session (`expiresInMinutes`, `metadata.hold_id`, VAT lines, `application_fee_amount = feeMinor + vatMinor`); failure → release, off-line answer.
11. `attach_hold_session(hold, session.id, session.expires_at)`: true → `{url, reference}`. False → expire the new session (best effort) and answer 409 "being prepared". RPC error → expire the session (best effort), release, off-line answer.

### 2.9 Webhook algorithm (B)

1. Verify signature (400 as today); service client (503 as today).
2. `stripe_event_begin(id, type)`: `done` → 200 `{received:true, duplicate:true}`; `busy` → 409; `process` → continue.
3. `checkout.session.completed` (outcome `pending` when `payment_status = 'unpaid'`, else `paid`), `…async_payment_succeeded` (`paid`), `…async_payment_failed` (`failed`), `…expired` (`expired`) → `apply_checkout_session(…)`. `customer.subscription.deleted` and `charge.refunded` as today (the trigger guards the refund transition).
4. Emails after the function returns (only when not `ignored`): `claim_notification('payment', payment_id)` true → send `paymentNotificationEmail`; `needs_attention` set and `claim_notification('payment_attention', payment_id)` true → send `paymentConflictEmail`. A send that fails (`ok: false`) → `release_notification` for that claim and treat the event as failed.
5. Success → `stripe_event_finish(id, true)` → 200 `{received:true}`. Any error → `stripe_event_finish(id, false, message)` → 500 (Stripe retries; the function is idempotent and the claims stop repeats).

### 2.10 Cron algorithm (`runCloseAuctions`, B)

1. `cron_try_begin('close-auctions', 10)`; null → `{skipped:'busy'}` (route answers 200).
2. `close_due_auctions(closeAuctionArgs())`.
3. `pending_auction_notifications(50)` (covers lots closed lazily too). For each `winner_notice_due`: `claim_notification('auction_winner', result_id)` → send `auctionWonEmail` (sold) or `auctionReserveNotMetEmail`; failure → `release_notification`.
4. For the `admin_notice_due` lots: claim each with `auction_admin`; send one `auctionAdminSummaryEmail` for the claimed lots; failure → release them all.
5. `release_expired_holds()`, `prune_operational_data()`.
6. `cron_finish(run_id, ok, {closed, notified, released, pruned})` always (in `finally`).

### 2.11 Exact user-facing wording

- Reserved (409): "This item is reserved by another buyer until {formatLondonTime}. Our concierge can tell you if it becomes available." (no time part when `reserved_until` is null: "This item is reserved by another buyer.")
- Sold (410): "This item has been sold."
- Being prepared (409): "Your payment page is being prepared. Please wait a moment and try again."
- Bank transfer awaited (409): "Your bank transfer is awaited. The item stays reserved for you; our concierge will confirm when the money arrives."
- Another hold (`PT429` from `reserve_listing`): "You already have another item reserved. Please complete that payment first, or try again once its reservation ends."
- Hold deposit Stripe line description: "Refundable hold deposit. Once it is received, we will not offer this item to anyone else on RequestLuxury for {n} days, and we ask the dealer to hold it for you. Credited against the price, or refunded if you do not proceed."
- `ContactCard`: "Hold period: {n} days"; "Reserved until {formatLondonTime}"; "Reserved"; "Sold"; with VAT on, total label "Total including Buyer's Service Fee and VAT on the fee".
- Showcase notice (`AuctionBox`): "Showcase lot: illustrative only, bidding is closed."
- `AuctionBox` after close, winner: "Congratulations, you won this lot. Total due {total_usd} (hammer price, {premium}% premium{, VAT on the premium}). Please pay by {payment_due_at}." with "Settle via Stripe" and "View invoice"; ended but not closed: "This auction has ended. The result is being confirmed."
- `bidStatusLabel`: `leading` "Leading" (green); `outbid` "Outbid" (red); `won` with invoice "Won: payment due {date}" (green, link "View invoice" to `/invoice/{invoice_number}`); `won` without invoice "Won: invoice being prepared" (green); `won` with `payment_status = 'paid'` "Won: paid" (green); `reserve_not_met` "Reserve not met" (neutral, note "Our concierge will contact you"); `lost` "Not won" (neutral); `void` "Showcase lot: no sale" when `is_showcase`, else "Lot withdrawn: no sale" (neutral).
- Invoice currency sentence (charge currency not USD): "Amounts are shown in US dollars. Payment is taken in {currency} at the exchange rate on the day of payment."
- Outage page: heading "Temporarily unavailable"; text "Our listings are briefly unavailable while we restore a connection. Please try again in a few minutes, or email the concierge desk."; button "Try again".
- Stays, "How a stay enquiry works": you tell us the one stay you want; we pass it to a suitable operator, and if we cannot find one, we will tell you; the operator confirms availability, sends its own terms and takes payment directly; the operator may pay us a commission, and the operator sets the price.
- Stays notice box and confirmation email: "This is an enquiry, not a booking. Nothing is reserved until the operator confirms it in writing. RequestLuxury does not take payment for stays."
- Terms section 7, stays paragraph (B): "For villas, chalets and cottages we act only as an introducer. We pass your enquiry to a suitable operator. The operator contracts with you, sets the price and takes all payments and deposits. The operator may pay us a commission." (flag for solicitor review in `docs/MONEY-PHASE1.md`).

---

## 3. File ownership (one owner per file, no overlaps)

Builders edit only these files plus new files they create inside their area.

**A Database:** `supabase/schema.sql`, `supabase/seed.sql`, `supabase/migrations/20261123000000_phase1.sql`, `supabase/migrations/20261123000100_phase1_lockdown.sql`, `supabase/rollback/**` (new), `tests/sql/**` (incl. `tests/sql/compat/**`), `types/index.ts`, `tests/unit/db-schema.test.ts` (new: both migration files exist; `app_schema_version` returns `20261123000000` in the additive file and `schema.sql`; `app_lockdown_applied` is `false`/`true`/`true` in additive/lockdown/`schema.sql`; every `create table if not exists public.*` in the migrations also appears in `schema.sql`; the columns in `LISTING_COLUMNS` equal the anon `select` column grant on `listings` in `schema.sql` and in the additive file).
SQL test files (each wrapped in `begin; … rollback;` except `80_concurrency.sql` (2.1); users created with `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)`; identity via `select set_config('request.jwt.claims', '{"sub":"…","role":"authenticated","aal":"aal2","amr":[{"method":"totp","timestamp":…}]}', true); set local role authenticated;` and `reset role;`; failures `raise exception 'FAIL: …'`): `10_auctions.sql`, `20_payments_holds.sql`, `30_listing_guard.sql`, `40_public_writes.sql`, `50_admin_mfa_audit.sql`, `60_ops.sql`, `70_grants.sql` (anon and authenticated have no privileges on `auction_results` except as granted, `listing_holds`, `stripe_events`, `rate_limits`, `email_log`, `cron_runs`, `audit_log`; every new function's execute rights match 2.2 using `has_function_privilege`; `select <every column of the anon listings grant>` from `listings` works as `anon` and as `authenticated`), `80_concurrency.sql`.

**B Money:** `app/api/stripe/**` (incl. new `availability/route.ts`), `app/api/cron/**` (new), `vercel.json` (new), `lib/stripe.ts`, `lib/constants.ts` (FEES, VAT and the one `LEAD_TYPE_LABELS` line), `lib/money.ts`, `lib/cron.ts`, `lib/auction-close.ts`, `lib/checkout-holds.ts`, `lib/stripe-webhook.ts`, `lib/email-money.ts` (all new), `app/api/bids/**`, `components/listing/ContactCard.tsx`, `components/listing/AuctionBox.tsx`, `app/(site)/invoice/**` (new), `app/(site)/checkout/**`, `app/(site)/terms/page.tsx` (sections 5, 6 and 7 wording only: hold period, payment within 7 days of the invoice, VAT only when shown, the stays paragraph), `docs/MONEY-PHASE1.md` (new), `tests/unit/money*.test.ts`.

**C Security:** `lib/auth.ts`, `middleware.ts` (aal2 and fresh TOTP for `/admin`, admin role for `/admin-mfa`, signed-in for `/invoice`), `lib/rate-limit.ts`, `lib/leads.ts`, `lib/supabase/actor.ts` (new), `lib/audit.ts` (new), `lib/email-security.ts` (new), `lib/listing-form.ts`, `next.config.mjs` (`X-Robots-Tag` only), `app/admin/**` (incl. the attention panel and `admin_set_auction_result_status` buttons on `/admin`), `components/admin/**` (incl. `ListingEditor.tsx`, `AdminNav.tsx`, new `MfaPanel.tsx`), `app/admin-mfa/**` (new), `app/auth/callback/route.ts`, `app/(site)/sign-in/**`, `app/api/leads/**`, `app/api/sponsor/**`, `app/api/sponsor-events/**`, `app/api/deal-room/**`, `app/api/dealers/**`, `app/(site)/account/**`, `tests/unit/security*.test.ts`.

**D Reliability/SEO/Stays:** `lib/data.ts`, `lib/email.ts`, `lib/seo.ts`, `lib/health.ts`, `lib/alerts.ts`, `lib/stays.ts` (new ones), `app/robots.ts`, `app/sitemap.ts`, `app/layout.tsx` (robots metadata only), `app/(site)/listing/[slug]/page.tsx` (structured data, showcase noindex, `generateStaticParams` catch), `app/error.tsx`, `app/global-error.tsx`, `app/api/health/**` (new), `app/api/listings/**` (503 on data errors), `app/api/stays/**` (new), `app/(site)/stays/**` (new), `app/(site)/privacy/page.tsx` (stays sharing and retention only), `components/forms/LeadForm.tsx` (`endpoint` prop), `components/layout/Footer.tsx` (one link), `.env.example`, `DEPLOYMENT_GUIDE.md` (a "Phase 1 upgrade" section), `docs/OPERATIONS-PHASE1.md` (new), `tests/unit/reliability*.test.ts`.

**Nobody edits:** `blender/**`, `package.json`, `package-lock.json`, `README.md`, `SPEC.md`, `lib/concierge.ts`, other pages and components not listed.

---

## 4. Test index

| Problem | SQL test (A) | Unit test |
|---|---|---|
| 1 | `10_auctions.sql`, `80_concurrency.sql` | `money-cron.test.ts`, `money.test.ts` (B) |
| 2 | `20_payments_holds.sql`, `80_concurrency.sql` | `money-checkout.test.ts`, `money-webhook.test.ts` (B) |
| 3 | `20_payments_holds.sql` | `money-webhook.test.ts`, `money.test.ts` (B) |
| 4 | `30_listing_guard.sql` | none (database rule) |
| 5 | `10_auctions.sql` | `security-account-bid-status.test.ts` (C) |
| 6 | `10_auctions.sql` | none |
| 7 | `20_payments_holds.sql` | `security-listing-form.test.ts` (C) |
| 8 | none | `money.test.ts`, `money-invoice.test.ts` (B) |
| 9 | none | `security-next-path.test.ts` (C) |
| 10 | `40_public_writes.sql` | `security-rate-limit.test.ts` (C) |
| 11 | `50_admin_mfa_audit.sql`, `30_listing_guard.sql` (g) | `security-mfa.test.ts` (C) |
| 14 | none | `reliability-seo.test.ts` (D) |
| 15 | none | `reliability-data.test.ts` (D) |
| 16 | `60_ops.sql` | `reliability-health.test.ts`, `reliability-email.test.ts` (D) |
| Stays | `60_ops.sql`, `40_public_writes.sql` | `reliability-stays.test.ts` (D) |
| Grants, re-runs, back-fill, compatibility | `70_grants.sql`, rule 9 re-runs, `10_auctions.sql` (m), `compat/01_ac000cd_still_works.sql` | `db-schema.test.ts` (A) |
| Lazy close in `GET /api/bids` | none | `money-cron.test.ts` (B): the GET handler calls `close_auction` with `closeAuctionArgs()` only when `ended && !closed` |

Manual checks after integration (not automated in Phase 1; the browser suite is Phase 2): `next build` with a deliberately wrong Supabase URL fails for `/` (documented) and a dynamic page shows "Temporarily unavailable" with a 5xx status; the MFA enrol and verify flow against the private local Supabase with a test admin (`config.toml` `[auth.mfa.totp]` enrol and verify enabled on the test stack; its default is UNKNOWN); a Stripe test-mode checkout is not part of Phase 1 (no Stripe connection is allowed in this phase).

---

## 5. Integration order

1. A lands first (schema, both migrations, rollback file, types); all database runs in rule 9 green.
2. C's `lib/` contracts (`rate-limit`, `actor`, `leads`, `auth`, `audit`) next, because B and D call them.
3. B and D in either order.
4. Final pass on the integrated branch: `npm run typecheck`, `npm run lint`, `npm test`, all database runs, then the manual checks above. Commit per builder with a clear message and the trailer line. No push.

---

## 6. Owner checklist (account owner actions, not builders'; D copies it into `docs/OPERATIONS-PHASE1.md`)

1. Confirm the Vercel plan; set `CRON_SECRET` in Vercel; switch `vercel.json` to `*/15` only on Pro (2.6).
2. Put the 15-minute crontab line with the secret on the home server (the secret stays outside the repository).
3. Set up an external uptime monitor on `/api/health` every 15 minutes.
4. Confirm the Supabase plan, that the project does not pause, and the backup retention.
5. Switch on Supabase Auth TOTP MFA (enrol and verify) in the dashboard.
6. Apply the additive migration, deploy, enrol the first admin MFA factor at once, then apply the lockdown migration (0.1).
7. Keep the `pg_dump` connection string outside the repository; run the first restore drill.
8. Check Stripe's bank-transfer (customer balance) expiry setting; how long an unpaid transfer stays open is UNKNOWN, which is why pending holds are never released automatically.
9. Check the Resend sending quota.
10. Say whether Cloudflare proxies the domain in front of Vercel (problem 10, IP keys).
11. Set `COMPANY_LEGAL_NAME`, `COMPANY_NUMBER`, `COMPANY_REGISTERED_OFFICE` (service address, never a home address).
12. Solicitor review: stays terms (section 7), hold wording, terms sections 5 and 6, retention periods.
13. Accountant review: the "For the accountant" section of `docs/MONEY-PHASE1.md` before any VAT is switched on.

---

## 7. Out of scope for Phase 1 (recorded so nobody builds it now)

Proxy bidding, outbid and ending-soon emails, bid cancellation tool, named staff accounts, the browser test suite and CI, the redesign, Rolex imagery removal and copy promises (problems 12 and 13), server-side translations, FX rate locking, Connect refund and reversal handling, dealer plan billing fixes, the Cloudinary dealer-signature gap, nonce-based CSP, a gap-free invoice series (if the accountant asks for one), `cf-connecting-ip` handling behind Cloudflare, skipping live lots when a dealer is suspended.

---

## 8. Review decisions (hostile review of revision 1, 44 items)

Spot checks made for this revision (VERIFIED at `024567a`): `app/admin/actions.ts:201` archives every approved listing of a suspended dealer; `is_privileged()` is true for the service role (`schema.sql:313-316`) so `leads_before_insert` skips the approval check (`:615-617`); `AuctionBox.tsx:200-206` computes the settle amount from live data; `ContactCard.tsx` and `AuctionBox.tsx` are client components and `ContactCard.tsx:131` totals have no VAT; `create_lead` returns `lead_fee_tier_gbp` (`:704`); `clientIp` uses the first `x-forwarded-for` entry.

| # | Decision | Where |
|---|---|---|
| 1 | Accepted: one atomic `apply_checkout_session`; emails claimed after commit. The `effects_applied_at` alternative is not needed. | 2.2.17, 2.9, P3 |
| 2 | Accepted: three-way `process/done/busy`; `busy` → 409. | 2.2.17, 2.9, P3 tests |
| 3 | Accepted: paid on a released hold re-converts only if no other hold, else conflict; never raises. | 2.2 settlement rules, P2 (j) |
| 4 | Accepted: only an `expired` session is released; complete but unpaid → 409 bank transfer awaited. | 2.8 step 7 |
| 5 | Accepted: attach only where no session, "being prepared" under 2 minutes, settle by `metadata.hold_id`, extra session expired. | 2.2.16, 2.8, P2 (k)(l) |
| 6 | Accepted: hold expiry = session expiry + 5 minutes; session expiry 35 minutes computed right before each create. | 2.2.16, 2.7 `lib/stripe.ts` |
| 7 | Accepted: global lock order; `unique_violation` → `PT409`; insert on conflict then select for update. | 0 rule 7 |
| 8 | Accepted: re-check after lock; hammer from `auction_bids`; bid trigger uses `clock_timestamp()`. | P1, 2.2.23 |
| 9 | Accepted: `cron_try_begin`/`cron_finish`, claim before send, `pending_auction_notifications`, `admin_notified_at` defined. | 2.2.14, 2.2.18, 2.10 |
| 10 | Accepted: deps take the client (`db`), never a detached method. | 2.7 |
| 11 | Accepted: non-approved lots close as `void`; settlement depends on the result row. The "suspension skips live lots" alternative is deferred (section 7). | P1, 2.2.16 |
| 12 | Accepted: `admin_set_auction_result_status` plus `/admin` buttons and overdue list (C). | 2.2.14, 2.2.20 |
| 13 | Accepted: per-IP new-hold limit, one unpaid hold per email, reserve before register, no hold for off-line answers, release on register failure. Requiring sign-in is rejected: it would change the existing guest checkout. | 2.2.16, 2.8 |
| 14 | Accepted: pending bank-transfer holds are never auto-released. | 2.2 settlement rules |
| 15 | Accepted: `create_lead`/`unlock_deal_room` check approval for every caller; public lookups use `getPublicClient()`; service-client rule stated. | 0 rule 6, P10 |
| 16 | Accepted: `profiles.role` changes always audited, actor `system`. | 2.2.5, P11 (i) |
| 17 | Accepted: per-table allow-list, exclusions, truncation, never fails the parent write. | 2.2.5 |
| 18 | Accepted: enrol only without a verified factor, owner enrols first, email on factor added, 12-hour re-verify. | P11 |
| 19 | Accepted: public health body minimal; full report behind the Bearer secret. | P16, 2.4 |
| 20 | Accepted: tier returned only to privileged or admin callers. | 2.2.22 |
| 21 | Accepted: alert only from `/api/health`, hourly per instance, no `email_log` write. | P15 |
| 22 | Accepted: header order documented and tested; Cloudflare case UNKNOWN on the owner checklist; roll-back of failed increments noted. | P10, 6 |
| 23 | Accepted in part: split into additive and lockdown files with rollback. Rejected: `begin; … commit;` inside the files, because a file that the Supabase CLI already applies as one unit could commit half-way (INFERRED); atomicity comes from `psql --single-transaction` and the CLI instead. | 0.1 |
| 24 | Accepted: `backfill_auction_results` at cut-over, marked notified, paid where a paid settlement exists. | 2.1 |
| 25 | Accepted: previews must use a separate or migrated database. | 0.1 |
| 26 | Accepted: `void` status and the ended-but-not-closed rule and labels. | 2.2.12, 2.11 |
| 27 | Accepted: winner-only amounts in `auction_state`; `AuctionBox` uses `closed`/`i_am_winner`. | 2.2.13, P1 |
| 28 | Accepted: `fee_vat_rate` in `/api/stripe/availability` (B); card totals include VAT when on. | 2.4, P8 |
| 29 | Accepted: `PT409` detail = ISO expiry, helper takes `details`, London time, kind ↔ `sale_mode` map. | 2.1, 2.2.16, 2.7 |
| 30 | Accepted: `ClosedLot.slug` nullable (slug snapshot), availability 404, `/api/bids` 429, `submitLead` 503 and 400 mapping. | 2.3, 2.4, P10 |
| 31 | Accepted: `anon` gets permission denied; test fixed. | P1 (j) |
| 32 | Accepted: `closeAuctionArgs()` is the only source. | 2.7 |
| 33 | Accepted: daily default; `next.config.mjs` repeats the exact check. | 2.6, P14 |
| 34 | Accepted in part: privacy page to D; stays confirmation template to D. Rejected: giving `lib/concierge.ts` and terms section 7 to D: `parseStayEnquiry` normalises case and flexible dates use a select, so `concierge.ts` needs no change, and the terms page keeps one owner (B) with the section 7 text fixed in 2.11. | Stays, 2.11, 3 |
| 35 | Accepted: `/admin` attention panel from `admin_money_attention()`. | 2.2.20 |
| 36 | Accepted: wording limited to what the platform controls. | 2.11 |
| 37 | Accepted: operator and commission wording changed; no cross-selling on `/stays` or in stays emails. | Stays, 2.11 |
| 38 | Accepted: "Nothing has been lost" removed. | 2.11 |
| 39 | Accepted: VAT number validation, accountant list, currency sentence, seller variables (new env vars, section 2.5 updated). | P8, 2.5 |
| 40 | Accepted: no personal names or personal paths in committed documents; the test script is referred to as `$RL_DBTEST`. | 0 rules 1 and 8 |
| 41 | Accepted: `email_log` 13 months, `audit_log` 6 years, in the privacy notice; flagged for solicitor review. | 2.2.21, P16 |
| 42 | Accepted: all listed tests added (concurrency with `dblink`, unique indexes, grants, re-runs, 10 KB audit, reopened end time, webhook retry and busy, checkout, lazy close, invoice access, VAT off, stays bypass, back-fill). | sections 1, 4 |
| 43 | Accepted: owner checklist. | 6 |
| 44 | Accepted: "un-pause the database before deploying" documented. | 0.1 |
