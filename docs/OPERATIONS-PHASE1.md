# RequestLuxury: running Phase 1 (operations notes)

Written 23 November 2026 for the account owner and anyone who looks after the site.
It covers the Phase 1 upgrade (safety and money fixes): how to deploy and roll back,
the new environment variables, the scheduled job and the health check, where to look
when something goes wrong, admin two-factor sign-in, backups, and the owner checklist.

Labels: **UNKNOWN** means it cannot be checked from the code and the account owner must
confirm it; **INFERRED** means it follows from the code or the providers' documentation
but has not been tested against the live accounts.

---

## 1. Deploy order

The database change comes in two files so the current live site keeps working until
the new code is live.

| File | What it does | Effect on the current live site |
|---|---|---|
| `supabase/migrations/20261123000000_phase1.sql` (additive) | New tables, columns, functions and checks; back-fills auctions that have already ended | Keeps working. Bids on showcase or closed lots, dealer edits to live auctions and enquiries on unapproved listings are now refused (these are fixes) |
| `supabase/migrations/20261123000100_phase1_lockdown.sql` (lockdown) | Removes anonymous direct writes; admin requires two-factor sign-in (aal2) | Breaks the old site's anonymous forms, sponsor counting and admin without two-factor, by design |

Apply each file as one unit, for example:

```bash
psql "$DATABASE_URL" --single-transaction -v ON_ERROR_STOP=1 -f supabase/migrations/20261123000000_phase1.sql
```

(`$DATABASE_URL` comes from Supabase → Project Settings → Database and is never saved in
the repository.) In the Supabase SQL Editor, paste and run the whole file at once. The
files contain no `begin;`/`commit;` of their own on purpose.

Steps, in this order:

1. **Apply the additive migration.** The old site keeps working.
2. **Deploy and promote the Phase 1 code.** `/api/health` must answer 200. The full
   report (section 4) shows `schema.lockdown: false` and status `degraded`; that is
   expected at this point.
3. **The account owner signs in to `/admin` and enrols the first two-factor factor
   straight away** (section 7). Confirm `/admin` opens after the code is entered.
4. **Apply the lockdown migration.** The full health report now shows `lockdown: true`
   and, once the scheduled job has run, status `ok`.

Do not leave a gap between steps 2 and 3: until the owner's factor is enrolled, anyone
who knows the admin password could enrol their own.

### Rollback

- **Before step 4:** redeploy the previous production deployment in Vercel (commit
  `ac000cd`). Nothing else is needed; the additive migration is harmless to the old code.
- **After step 4:** run `supabase/rollback/20261123000100_phase1_lockdown_rollback.sql`
  (restores the old policies and grants and the password-only admin check), then
  redeploy `ac000cd`. The additive migration is never rolled back.

### Preview deployments

Phase 1 code against a database without the additive migration fails every listing
query (it reads the new columns). Point preview deployments at a separate database or
one that is already migrated, never at an un-migrated production database.

### Deploying while the database is down

Building `/`, `/auctions` and the sitemap fails while the database is paused or down.
This is deliberate: a build must not save an empty shop. **Un-pause or restore the
database first, then deploy.** Pages already built keep showing their last good
version while the database is down.

---

## 2. Environment variables added in Phase 1

Set them in Vercel → Project → Settings → Environment Variables, then **Redeploy**
(values are read at build time). They are also listed in `.env.example`.

| Name | What it is | Default |
|---|---|---|
| `CRON_SECRET` | Random string of at least 32 characters. Protects `/api/cron/close-auctions` and unlocks the full `/api/health` report. Vercel sends it to its own scheduled jobs automatically | Unset: the scheduled job answers 503 and the health check gives the short answer only |
| `NEXT_PUBLIC_ALLOW_INDEXING` | `true` lets search engines index the site. Anything else, including unset, blocks them (robots.txt, page headers and the sitemap) | Unset (blocked) |
| `BUYER_FEE_VAT_RATE` | VAT rate on the Buyer's Service Fee and Winning Bidder Premium, decimal 0 to 0.25 | `0` (off) |
| `COMPANY_VAT_NUMBER` | VAT number on invoices (`GB` and 9 or 12 digits). VAT is charged only when this is valid and the rate is above 0 | Unset |
| `COMPANY_LEGAL_NAME`, `COMPANY_NUMBER`, `COMPANY_REGISTERED_OFFICE` | Seller details on auction invoices. The office must be a registered or service address, never a home address | Unset (not shown) |
| `ALERT_EMAIL` | Where outage alerts go | `ADMIN_EMAIL`, then the concierge address |

Keep `NEXT_PUBLIC_ALLOW_INDEXING` unset on previews and until the showcase listings are
retired. VAT stays off until the accountant has reviewed `docs/MONEY-PHASE1.md`.

---

## 3. The scheduled job (closing auctions)

`/api/cron/close-auctions` closes ended auctions, emails winners and the desk, releases
expired reservations and deletes old operational records (section 6). A run lock makes
overlapping calls harmless.

- `vercel.json` runs it **once a day at 07:00 UTC**. That schedule works on every
  Vercel plan; a more frequent one fails the deployment on the Hobby plan (INFERRED
  from Vercel's published plan limits).
- **Every 15 minutes it is called from the home server's crontab**, with the secret read
  from a file outside the repository, for example:

  ```cron
  */15 * * * * curl -fsS -m 60 -H "Authorization: Bearer $(cat ~/.config/requestluxury/cron-secret)" https://requestluxury.com/api/cron/close-auctions > /dev/null
  ```

  Make the secret file readable by its owner only (`chmod 600`).
- Never schedule anything more often than every 15 minutes: a per-minute job previously
  used up a free database plan.
- If the Vercel plan is confirmed as Pro, change `vercel.json` to `"*/15 * * * *"` and
  remove the crontab line.

Winners can pay as soon as a lot ends (the site closes a lot when someone looks at it);
only the emails wait for the next run.

---

## 4. Health check and uptime monitor

`GET https://requestluxury.com/api/health` asks the database for `health_check()` with
a 3-second limit. It is never cached.

| Answer | Meaning |
|---|---|
| 200, `status: "ok"` | Database answers, schema version `20261123000000`, lockdown applied, scheduled job succeeded within 26 hours |
| 200, `status: "degraded"` | Site works, but the lockdown migration is not applied yet, or the scheduled job has not succeeded for over 26 hours (check the crontab line and `CRON_SECRET`) |
| 503, `status: "down"`, `Retry-After: 120` | Database not answering, too slow, not configured, or on the wrong schema version |

The public answer contains only `status`, `time` and whether the database and schema
checks passed. The full report (latency, error kind, schema versions, lockdown, last
scheduled run and which integrations are configured, as true/false only) needs the
secret:

```bash
curl -s -H "Authorization: Bearer $(cat ~/.config/requestluxury/cron-secret)" https://requestluxury.com/api/health
```

**Set up an external uptime monitor** (any service that can call a URL every 15 minutes
and alert on a non-200 answer) on `/api/health`. This is the primary alert. In addition,
when the check answers `down` the site emails `ALERT_EMAIL` at most once an hour from
each server; that email is not recorded in `email_log`, because the database is usually
what is down.

---

## 5. If the database pauses or fails

What visitors see: pages that need the database show **"Temporarily unavailable"** with a
"Try again" button and the concierge address. Pages built earlier keep their last good
version. Enquiry forms answer "Our enquiry service is briefly unavailable".

What to do:

1. Open the Supabase dashboard. If the project is paused, restore it. If it is over a
   quota, see the plan's usage page.
2. Wait for `/api/health` to answer 200.
3. Only then deploy anything (section 1, "Deploying while the database is down").
4. Check `email_log` (section 6) for emails marked `failed` while it was down.

---

## 6. Records to read when something looks wrong

Run these in the Supabase SQL Editor (it runs with full rights). From `/admin`, the same
information is on **/admin → Emails**, **/admin → Audit** and the attention panel on
**/admin**.

**Emails sent** (`email_log`: recipient, subject and outcome; never the message itself):

```sql
select created_at, template, to_email, subject, status, error
from public.email_log order by created_at desc limit 50;
```

`status` is `sent`, `logged_only` (no Resend key: printed to the server log instead),
`failed` (Resend refused or could not be reached; see `error`) or `skipped`.

**Administrative changes** (`audit_log`: who changed what, with old and new values of a
short list of columns; never descriptions, notes, emails or messages):

```sql
select created_at, actor_email, actor_role, action, target_type, target_id, details
from public.audit_log order by created_at desc limit 50;
```

**Scheduled job runs** (`cron_runs`):

```sql
select job, started_at, finished_at, ok, details
from public.cron_runs order by started_at desc limit 20;
```

A run with `finished_at` empty and an old `started_at` stopped part-way; the next run
starts once its 10-minute lease has passed.

**The attention panel on `/admin`** lists payments that need a person (for example
`double_sale_refund_required`: two buyers paid for one item; refund one of them by hand
in the Stripe Dashboard, the site never refunds on its own), active reservations
(including bank transfers awaited for more than 7 days) and auction results awaiting
payment (overdue after the payment deadline), with the "Mark paid" and "Cancel result"
buttons.

**How long records are kept** (deleted by the scheduled job): rate-limit counters 2 days;
processed Stripe events 180 days; scheduled-job runs 90 days; `email_log` 13 months;
`audit_log` 6 years. Payments, auction results and reservations are never deleted by it.
The 13-month and 6-year periods are stated in the privacy notice and are **flagged for
solicitor review**.

---

## 7. Admin two-factor sign-in

After the lockdown migration, `/admin` needs the admin password **and** a code from an
authenticator app (Supabase Auth TOTP). The code is asked for again after 12 hours.

- **First factor:** the account owner enrols it straight after step 2 of the deploy
  (section 1): sign in, open `/admin`, follow `/admin-mfa`, scan the QR code with an
  authenticator app (or type the secret shown under it), enter the code.
- **"Factor added" email:** every time a factor is verified for the first time, an email
  goes to `ADMIN_EMAIL` and the concierge address. If you did not just add one, treat
  the admin account as compromised: change its password and remove the factor.
- Whether Supabase lets a password-only (aal1) session enrol a second factor through its
  API is **UNKNOWN**. So the account owner checks Supabase → Authentication → Users → the
  admin user → factors **after every "factor added" email and once a month**, and
  removes any factor they do not recognise.
- **Lost phone (recovery):** the account owner removes the factor in Supabase →
  Authentication → Users → the admin user, then signs in again and enrols a new one at
  `/admin-mfa`.
- Supabase Auth TOTP (enrol and verify) must be switched on in the Supabase dashboard.

---

## 8. Backups and restore drill

- **Supabase's own backups:** daily backups and how long they are kept depend on the
  plan. **UNKNOWN** until the account owner checks Supabase → Database → Backups.
- **Weekly copy from the home server,** with the connection string kept in a file
  outside the repository:

  ```cron
  30 3 * * 0 pg_dump "$(cat ~/.config/requestluxury/db-url)" --format=custom --no-owner --file="$HOME/backups/requestluxury-$(date +\%F).dump"
  ```

  Keep at least the last eight copies, and one copy off the home server.
- **Monthly restore drill:** restore the newest copy into the private local Supabase on
  the home server (never into production), for example
  `pg_restore --no-owner --clean --if-exists -d "<local test database>" <file>.dump`,
  then check that listings, leads, payments and `auction_results` are there.
- **Not in the database backup:** photos and videos (Cloudinary), the code (Git) and the
  environment variables (Vercel). Keep a copy of the environment variable names and
  where each value comes from; never put the values in the repository.

---

## 9. Stays enquiries

`/stays` (villas, chalets and cottages) takes enquiries only: one property, one stay, no
payment and nothing else bundled with it. Each enquiry arrives as a lead of type
"Stay enquiry" and the guest receives a confirmation saying that nothing is reserved
until the operator confirms in writing. The desk passes it to a suitable operator, who
contracts with the guest, sets the price and takes all payments and deposits. Never take
guest money for a stay and never add flights, transfers, lift passes, car hire or other
services to the same enquiry.

---

## 10. Owner checklist

1. Confirm the Vercel plan; set `CRON_SECRET` in Vercel; switch `vercel.json` to
   `*/15` only on Pro (section 3).
2. Put the 15-minute crontab line with the secret on the home server (the secret stays
   outside the repository).
3. Set up an external uptime monitor on `/api/health` every 15 minutes (section 4).
4. Confirm the Supabase plan, that the project does not pause, and the backup retention.
5. Switch on Supabase Auth TOTP two-factor (enrol and verify) in the dashboard.
6. Apply the additive migration, deploy, enrol the first admin factor at once, then apply
   the lockdown migration (section 1).
7. Keep the `pg_dump` connection string outside the repository; run the first restore
   drill (section 8).
8. Check Stripe's bank-transfer (customer balance) expiry setting. How long an unpaid
   transfer stays open is UNKNOWN. Reservations awaiting a bank transfer are released
   automatically after 14 days (or by an admin with "Release" in `/admin`); if the money
   arrives after that and the item has been sold to someone else, the payment is flagged
   for a refund.
9. Check the Resend sending quota.
10. Say whether Cloudflare proxies the domain in front of Vercel (the rate limits key on
    the visitor's address; behind Cloudflare every visitor would share its addresses).
11. Set `COMPANY_LEGAL_NAME`, `COMPANY_NUMBER` and `COMPANY_REGISTERED_OFFICE` (a service
    address, never a home address).
12. Solicitor review: stays terms (terms section 7), the hold wording, terms sections 5
    and 6, and the retention periods (section 6 above and the privacy notice).
13. Accountant review: the "For the accountant" section of `docs/MONEY-PHASE1.md` before
    any VAT is switched on.
