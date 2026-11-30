-- ============================================================================
-- REQUESTLUXURY.COM - PHASE 1 MIGRATION 20261123000000 (ADDITIVE)
-- ----------------------------------------------------------------------------
-- Safety and money fixes: auction close and invoices, item holds, an
-- idempotent Stripe ledger, database rate limits, an audit log, an email log,
-- cron bookkeeping, health check, and the stays enquiry lead type.
--
-- This file is ADDITIVE: the original site (commit ac000cd) keeps working
-- after it is applied. Every grant of ac000cd is kept, including the
-- anonymous inserts and RPCs. The second file
-- (20261123000100_phase1_lockdown.sql) removes those and makes is_admin()
-- require MFA (aal2). See docs/PHASE1_SPEC.md section 0.1.
--
-- Idempotent: the file can be applied twice. It contains no begin/commit.
-- Apply with: psql --single-transaction -v ON_ERROR_STOP=1 -f <this file>
-- (the Supabase CLI applies each migration file as one unit).
-- No existing row is deleted. The back-fill (end of file) only inserts
-- auction results for lots that ended before cut-over and sets
-- listings.auction_closed_at on them.
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. New columns, tables and constraints
-- ----------------------------------------------------------------------------

alter table public.listings add column if not exists hold_period_days int not null default 7;
alter table public.listings drop constraint if exists listings_hold_period_days_check;
alter table public.listings add constraint listings_hold_period_days_check check (hold_period_days between 1 and 60);
alter table public.listings add column if not exists auction_closed_at timestamptz;

alter table public.leads drop constraint if exists leads_lead_type_check;
alter table public.leads add constraint leads_lead_type_check check (lead_type in (
  'asset_inquiry', 'whatsapp_click', 'charter_request', 'bespoke_sourcing',
  'deal_room_unlock', 'b2b_web_build', 'education_concierge', 'concierge_service', 'stay_enquiry'));

-- One hold per item at a time, and one completed sale per unique item.
create table if not exists public.listing_holds (
  id                 uuid primary key default gen_random_uuid(),
  listing_id         uuid not null references public.listings (id) on delete cascade,
  kind               text not null check (kind in ('direct_buy', 'hold_deposit', 'auction_settlement')),
  status             text not null default 'active' check (status in ('active', 'released', 'converted')),
  buyer_email        text not null check (buyer_email = lower(buyer_email) and char_length(buyer_email) <= 320),
  buyer_id           uuid references public.profiles (id) on delete set null,
  stripe_session_id  text unique,
  expires_at         timestamptz,
  deposit_paid_at    timestamptz,
  payment_pending_at timestamptz,
  created_at         timestamptz not null default now(),
  released_at        timestamptz,
  converted_at       timestamptz
);
create unique index if not exists listing_holds_one_active on public.listing_holds (listing_id) where status = 'active';
create unique index if not exists listing_holds_one_sale on public.listing_holds (listing_id)
  where status = 'converted' and kind in ('direct_buy', 'auction_settlement');
create index if not exists listing_holds_email_idx  on public.listing_holds (buyer_email) where status = 'active';
create index if not exists listing_holds_expiry_idx on public.listing_holds (expires_at) where status = 'active';

alter table public.payments add column if not exists needs_attention text;
alter table public.payments drop constraint if exists payments_needs_attention_check;
alter table public.payments add constraint payments_needs_attention_check
  check (needs_attention is null or char_length(needs_attention) <= 120);
alter table public.payments add column if not exists hold_id uuid;
alter table public.payments add column if not exists notified_status text;
alter table public.payments add column if not exists attention_notified_at timestamptz;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'payments_hold_id_fkey' and conrelid = 'public.payments'::regclass) then
    alter table public.payments add constraint payments_hold_id_fkey
      foreign key (hold_id) references public.listing_holds (id) on delete set null;
  end if;
end;
$$;
create index if not exists payments_attention_idx on public.payments (created_at desc) where needs_attention is not null;
create index if not exists payments_intent_idx on public.payments (stripe_payment_intent_id);

-- One frozen result per closed auction lot.
create sequence if not exists public.invoice_number_seq;

create table if not exists public.auction_results (
  id                 uuid primary key default gen_random_uuid(),
  listing_id         uuid unique references public.listings (id) on delete set null,
  listing_title      text not null,
  listing_slug       text,
  is_showcase        boolean not null default false,
  outcome            text not null check (outcome in ('sold', 'reserve_not_met', 'no_bids', 'void')),
  status             text not null check (status in ('awaiting_payment', 'paid', 'reserve_not_met', 'no_bids', 'cancelled')),
  winner_id          uuid references public.profiles (id) on delete set null,
  winner_email       text,
  winner_name        text,
  winner_paddle      text,
  hammer_price_usd   numeric(14,2) not null default 0,
  premium_rate       numeric(6,4)  not null default 0,
  premium_usd        numeric(14,2) not null default 0,
  vat_rate           numeric(6,4)  not null default 0,
  vat_usd            numeric(14,2) not null default 0,
  total_usd          numeric(14,2) not null default 0,
  invoice_number     text unique,
  payment_due_at     timestamptz,
  closed_at          timestamptz not null default now(),
  backfilled         boolean not null default false,
  winner_notified_at timestamptz,
  admin_notified_at  timestamptz,
  paid_at            timestamptz,
  payment_id         uuid references public.payments (id) on delete set null,
  status_note        text check (status_note is null or char_length(status_note) <= 500)
);
create index if not exists auction_results_status_idx on public.auction_results (status, payment_due_at);
create index if not exists auction_results_winner_idx on public.auction_results (winner_id);
create index if not exists auction_results_notice_idx on public.auction_results (closed_at)
  where winner_notified_at is null or admin_notified_at is null;

-- Stripe event ledger: each event is processed once.
create table if not exists public.stripe_events (
  id           text primary key,
  type         text not null,
  claimed_at   timestamptz,
  processed_at timestamptz,
  attempts     int not null default 1,
  last_error   text check (last_error is null or char_length(last_error) <= 1000),
  created_at   timestamptz not null default now()
);

-- Every full refund Stripe reports, so a refund that arrives before its payment is recorded is not lost.
create table if not exists public.stripe_refunds (
  payment_intent_id text primary key check (char_length(payment_intent_id) <= 255),
  event_id          text check (event_id is null or char_length(event_id) <= 255),
  refunded_at       timestamptz not null default now()
);

-- Fixed-window rate-limit counters shared by every server instance.
create table if not exists public.rate_limits (
  bucket       text primary key check (char_length(bucket) <= 200),
  window_start timestamptz not null default now(),
  hits         int not null default 0
);

-- Append-only record of who changed what. No foreign key on the actor: the record outlives the account.
create table if not exists public.audit_log (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  actor_id    uuid,
  actor_email text,
  actor_role  text not null check (actor_role in ('admin', 'dealer', 'buyer', 'system')),
  action      text not null check (action ~ '^[a-z0-9_.:-]{2,80}$'),
  target_type text check (target_type is null or char_length(target_type) <= 60),
  target_id   text check (target_id is null or char_length(target_id) <= 120),
  details     jsonb not null default '{}'::jsonb check (jsonb_typeof(details) = 'object' and pg_column_size(details) <= 8192)
);
create index if not exists audit_log_created_idx on public.audit_log (created_at desc);

-- One row per email the site sends (never the body).
create table if not exists public.email_log (
  id           uuid primary key default gen_random_uuid(),
  created_at   timestamptz not null default now(),
  template     text not null check (char_length(template) <= 60),
  to_email     text not null check (char_length(to_email) <= 1000),
  subject      text not null check (char_length(subject) <= 300),
  status       text not null check (status in ('sent', 'logged_only', 'failed', 'skipped')),
  provider_id  text,
  error        text check (error is null or char_length(error) <= 1000),
  related_type text check (related_type is null or char_length(related_type) <= 40),
  related_id   text check (related_id is null or char_length(related_id) <= 120)
);
create index if not exists email_log_created_idx on public.email_log (created_at desc);

-- Scheduled job runs, with a lease so two runs of one job never overlap.
create table if not exists public.cron_runs (
  id          bigint generated always as identity primary key,
  job         text not null check (char_length(job) <= 60),
  started_at  timestamptz not null default now(),
  lease_until timestamptz,
  finished_at timestamptz,
  ok          boolean,
  details     jsonb not null default '{}'::jsonb
);
create index if not exists cron_runs_job_idx on public.cron_runs (job, started_at desc);

-- ----------------------------------------------------------------------------
-- 2. Identity helpers and version markers
-- ----------------------------------------------------------------------------

-- Authenticator assurance level of the current API request ('aal1', 'aal2' or null).
create or replace function public.request_aal()
returns text language sql stable set search_path = '' as $$
  select case when s.aal in ('aal1', 'aal2') then s.aal end
  from (select nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'aal' as aal) s;
$$;

create or replace function public.app_schema_version()
returns text language sql immutable set search_path = '' as $$
  select '20261123000000'::text;
$$;

-- false until the lockdown migration (20261123000100) has been applied.
create or replace function public.app_lockdown_applied()
returns boolean language sql immutable set search_path = '' as $$
  select false;
$$;

-- Fixed-window counter. Returns true while the bucket is within its limit.
create or replace function public.rate_limit_hit(p_bucket text, p_limit int, p_window_seconds int)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  v_hits int;
begin
  if p_bucket is null or char_length(p_bucket) = 0 or char_length(p_bucket) > 200 then
    raise exception 'Invalid rate-limit bucket' using errcode = '22023';
  end if;
  if p_limit is null or p_limit < 1 then
    raise exception 'Invalid rate limit' using errcode = '22023';
  end if;
  if p_window_seconds is null or p_window_seconds not between 1 and 86400 then
    raise exception 'Invalid rate-limit window' using errcode = '22023';
  end if;

  insert into public.rate_limits as r (bucket, window_start, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
     set window_start = case when r.window_start <= now() - make_interval(secs => p_window_seconds)
                             then now() else r.window_start end,
         hits         = case when r.window_start <= now() - make_interval(secs => p_window_seconds)
                             then 1 else r.hits + 1 end
  returning r.hits into v_hits;

  return v_hits <= p_limit;
end;
$$;

-- ----------------------------------------------------------------------------
-- 3. Triggers (changed and new)
-- ----------------------------------------------------------------------------

-- 3.4 Listing moderation guard. A dealer edit returns the listing to
--     'pending_review'. A live or closed auction (approved, and with bids,
--     closed or past its end time) cannot be edited or withdrawn by the dealer.
create or replace function public.listings_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_privileged boolean := public.is_privileged();
begin
  new.updated_at := now();
  new.is_auction := (new.sale_mode = 'timed_auction');

  if tg_op = 'INSERT' then
    if not v_privileged then
      new.moderation_status       := 'pending_review';
      new.is_featured             := false;
      new.is_showcase             := false;
      new.admin_notes             := null;
      new.current_highest_bid_usd := 0;
      new.bid_count               := 0;
      new.auction_closed_at       := null;
      new.created_at              := now();
    end if;
  elsif not v_privileged then
    if old.is_auction and old.moderation_status = 'approved'
       and (old.bid_count > 0 or old.auction_closed_at is not null or old.auction_end_time <= now()) then
      raise exception 'This auction is live or closed and can no longer be edited. Please contact the concierge desk.'
        using errcode = '42501';
    end if;
    if old.is_auction and old.bid_count > 0 and (
         new.sale_mode         is distinct from old.sale_mode
      or new.auction_end_time  is distinct from old.auction_end_time
      or new.starting_bid_usd  is distinct from old.starting_bid_usd
      or new.reserve_price_usd is distinct from old.reserve_price_usd) then
      raise exception 'Auction terms cannot be changed once bidding has started' using errcode = '42501';
    end if;
    new.id                      := old.id;
    new.dealer_id               := old.dealer_id;
    new.is_featured             := old.is_featured;
    new.is_showcase             := old.is_showcase;
    new.admin_notes             := old.admin_notes;
    new.current_highest_bid_usd := old.current_highest_bid_usd;
    new.bid_count               := old.bid_count;
    new.auction_closed_at       := old.auction_closed_at;
    new.created_at              := old.created_at;
    -- A dealer may withdraw (archive) a listing. Any other edit is re-moderated.
    new.moderation_status := case when new.moderation_status = 'archived' then 'archived' else 'pending_review' end;
  end if;
  return new;
end;
$$;

-- 3.6 Auction engine: validates each bid, assigns the paddle, updates the lot
--     and applies the anti-sniping rule (a bid inside the final 120 seconds
--     extends the auction by 120 seconds). Showcase lots and closed lots take
--     no bids. The end time is checked against the wall clock.
create or replace function public.auction_bids_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_listing public.listings;
  v_bidder  uuid := (select auth.uid());
  v_minimum numeric;
  v_paddle  text;
  v_now     timestamptz;
  v_prev    text := current_setting('requestluxury.internal_write', true);
begin
  if v_bidder is null then
    if public.request_role() in ('anon', 'authenticated') or new.bidder_id is null then
      raise exception 'Please sign in to place a bid' using errcode = '42501';
    end if;
    v_bidder := new.bidder_id;                -- service role acting for a bidder
  end if;

  new.id         := coalesce(new.id, gen_random_uuid());
  new.bidder_id  := v_bidder;
  new.created_at := now();

  if not exists (select 1 from public.profiles p where p.id = v_bidder and p.is_verified_buyer) then
    raise exception 'Bidding is reserved for verified buyers' using errcode = '42501';
  end if;

  -- Refuse an obviously invalid bid before waiting for the lot's row lock, so a stream of bad
  -- bids cannot hold up real ones. Every rule is checked again under the lock below.
  select * into v_listing from public.listings where id = new.listing_id;
  if not found or v_listing.moderation_status <> 'approved' or not v_listing.is_auction then
    raise exception 'This lot is not open for bidding' using errcode = '22023';
  end if;
  if v_listing.is_showcase then
    raise exception 'Showcase lots are illustrative and do not accept bids' using errcode = '22023';
  end if;
  if v_listing.auction_closed_at is not null then
    raise exception 'This auction has closed' using errcode = '22023';
  end if;
  -- The minimum only ever rises, so a bid below the last committed minimum is too low.
  v_minimum := public.minimum_next_bid(v_listing.starting_bid_usd, v_listing.current_highest_bid_usd, v_listing.bid_count);
  if new.bid_amount_usd is null or new.bid_amount_usd < v_minimum then
    raise exception 'The minimum bid is now USD %', to_char(v_minimum, 'FM999,999,999,990') using errcode = '22023';
  end if;

  select * into v_listing from public.listings where id = new.listing_id for update;

  if not found or v_listing.moderation_status <> 'approved' or not v_listing.is_auction then
    raise exception 'This lot is not open for bidding' using errcode = '22023';
  end if;
  v_now := clock_timestamp();
  if v_listing.is_showcase then
    raise exception 'Showcase lots are illustrative and do not accept bids' using errcode = '22023';
  end if;
  if v_listing.auction_closed_at is not null or v_listing.auction_end_time is null
     or v_now >= v_listing.auction_end_time then
    raise exception 'This auction has closed' using errcode = '22023';
  end if;
  if exists (select 1 from public.dealers d where d.id = v_listing.dealer_id and d.owner_id = v_bidder) then
    raise exception 'Sellers cannot bid on their own lots' using errcode = '42501';
  end if;
  if public.request_role() = 'authenticated'
     and not public.rate_limit_hit('db:bid:' || v_bidder::text, 30, 60) then
    raise exception 'Too many requests. Please wait a moment and try again.' using errcode = 'PT429';
  end if;

  v_minimum := public.minimum_next_bid(v_listing.starting_bid_usd, v_listing.current_highest_bid_usd, v_listing.bid_count);
  if new.bid_amount_usd < v_minimum then
    raise exception 'The minimum bid is now USD %', to_char(v_minimum, 'FM999,999,999,990') using errcode = '22023';
  end if;

  select b.bidder_paddle into v_paddle
    from public.auction_bids b
   where b.listing_id = new.listing_id and b.bidder_id = v_bidder
   limit 1;
  if v_paddle is null then
    select 'P-' || (101 + count(distinct b.bidder_id))::text into v_paddle
      from public.auction_bids b
     where b.listing_id = new.listing_id;
  end if;
  new.bidder_paddle := v_paddle;

  perform set_config('requestluxury.internal_write', 'on', true);
  update public.listings l
     set current_highest_bid_usd = new.bid_amount_usd,
         bid_count               = l.bid_count + 1,
         auction_end_time        = case
                                     when l.auction_end_time - v_now <= interval '120 seconds'
                                       then l.auction_end_time + interval '120 seconds'
                                     else l.auction_end_time
                                   end
   where l.id = new.listing_id;
  perform set_config('requestluxury.internal_write', coalesce(v_prev, ''), true);

  return new;
end;
$$;

-- 3.7 Leads: reference code (RL-YYYY-NNNNN), dealer attribution, fee tier and
--     the 12-month protection window are always set by the database.
--     A stay enquiry covers one property and one stay only, for every caller.
create or replace function public.leads_before_insert()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_privileged boolean := public.is_privileged();
  v_price      numeric;
  v_dealer     uuid;
  v_status     text;
  v_arrival    date;
  v_departure  date;
  v_adults     numeric;
  v_children   numeric;
begin
  new.id          := coalesce(new.id, gen_random_uuid());
  new.buyer_name  := btrim(new.buyer_name);
  new.buyer_email := lower(btrim(new.buyer_email));
  new.metadata    := coalesce(new.metadata, '{}'::jsonb);

  if new.lead_type = 'stay_enquiry' then
    -- The same rules as parseStayEnquiry in lib/stays.ts: known keys, single values only
    -- (no lists or nested objects), one date range and one party.
    if new.listing_id is not null
       or jsonb_typeof(new.metadata) <> 'object'
       or exists (
            select 1
              from jsonb_each(case when jsonb_typeof(new.metadata) = 'object' then new.metadata else '{}'::jsonb end) as e
             where e.key not in ('stay_type', 'destination', 'arrival', 'departure', 'adults', 'children',
                                 'budget_gbp_per_week', 'flexible_dates', 'source')
                or jsonb_typeof(e.value) in ('object', 'array'))
       or coalesce(new.metadata ->> 'source', '') <> 'stays'
       or coalesce(new.metadata ->> 'stay_type', '') not in ('villa', 'chalet', 'cottage')
       or char_length(btrim(coalesce(new.metadata ->> 'destination', ''))) not between 2 and 120
       or char_length(coalesce(new.metadata ->> 'arrival', '')) <> 10
       or char_length(coalesce(new.metadata ->> 'departure', '')) <> 10
       or substr(new.metadata ->> 'arrival', 5, 1) <> '-' or substr(new.metadata ->> 'arrival', 8, 1) <> '-'
       or substr(new.metadata ->> 'departure', 5, 1) <> '-' or substr(new.metadata ->> 'departure', 8, 1) <> '-' then
      raise exception 'A stay enquiry covers one property and one stay only' using errcode = '22023';
    end if;
    -- Dates as YYYY-MM-DD, whole numbers of guests. Checked by casting, not with regular
    -- expressions: several patterns ending in a dollar sign here made the Supabase CLI
    -- cut this function short when splitting the file into statements.
    begin
      v_arrival   := (new.metadata ->> 'arrival')::date;
      v_departure := (new.metadata ->> 'departure')::date;
      v_adults    := (new.metadata ->> 'adults')::numeric;
      v_children  := coalesce((new.metadata ->> 'children')::numeric, 0);
    exception when others then
      raise exception 'A stay enquiry covers one property and one stay only' using errcode = '22023';
    end;
    if v_departure <= v_arrival or v_departure - v_arrival > 60
       or v_adults is null or v_adults <> trunc(v_adults) or v_adults not between 1 and 30
       or v_children <> trunc(v_children) or v_children not between 0 and 30 then
      raise exception 'A stay enquiry covers one property and one stay only' using errcode = '22023';
    end if;
    new.lead_fee_tier_gbp := 0;
  end if;

  if not v_privileged or new.lead_reference_code is null then
    new.lead_reference_code := 'RL-' || to_char(now(), 'YYYY') || '-' ||
                               lpad(nextval('public.lead_reference_seq')::text, 5, '0');
  end if;

  if not v_privileged then
    new.dealer_id             := null;
    new.lead_fee_tier_gbp     := 0;
    new.admin_status          := 'new';
    new.forwarded_at          := null;
    new.created_at            := now();
    new.protection_expires_at := now() + interval '12 months';
  end if;

  if new.listing_id is not null then
    select l.price_usd, l.dealer_id, l.moderation_status
      into v_price, v_dealer, v_status
      from public.listings l
     where l.id = new.listing_id;
    if not found or (v_status <> 'approved' and not v_privileged) then
      raise exception 'This listing is not available' using errcode = '22023';
    end if;
    new.dealer_id := coalesce(new.dealer_id, v_dealer);
  elsif (new.metadata ->> 'budget_usd') ~ '^[0-9]{1,12}(\.[0-9]{1,2})?$' then
    v_price := (new.metadata ->> 'budget_usd')::numeric;
  end if;

  if new.lead_type <> 'stay_enquiry' and coalesce(new.lead_fee_tier_gbp, 0) = 0 then
    new.lead_fee_tier_gbp := public.lead_fee_tier_gbp(v_price);
  end if;
  return new;
end;
$$;

-- 3.8 Payment status transitions (the same table as canTransitionPayment in lib/money.ts):
--     same to same, pending to paid/failed/expired, failed or expired to paid,
--     paid to refunded. refunded is final and nothing returns to pending.
create or replace function public.payment_status_allowed(p_from text, p_to text)
returns boolean language sql immutable set search_path = '' as $$
  select coalesce(
       p_from = p_to
    or (p_from = 'pending' and p_to in ('paid', 'failed', 'expired'))
    or (p_from in ('failed', 'expired') and p_to = 'paid')
    or (p_from = 'paid' and p_to = 'refunded'), false);
$$;

create or replace function public.payments_status_guard()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not public.payment_status_allowed(old.status, new.status) then
    new.status := old.status;
  end if;
  return new;
end;
$$;

drop trigger if exists payments_status_guard on public.payments;
create trigger payments_status_guard
  before update of status on public.payments
  for each row execute function public.payments_status_guard();

-- 3.9 Audit log. Records who changed what for the tables below. Long text is
--     cut to 200 characters. Descriptions, specs, images, notes, reserve
--     prices, metadata and any name, email, phone or message are never stored.
--     The audit never fails the write it records.
create or replace function public.audit_row_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid;
  v_actor   public.profiles;
  v_allowed text[];
  v_always  boolean;
  v_old     jsonb;
  v_new     jsonb;
  v_changed text[];
  v_pick    text[];
  v_o       jsonb := '{}'::jsonb;
  v_n       jsonb := '{}'::jsonb;
  v_details jsonb;
  v_key     text;
begin
  begin
    v_uid := (select auth.uid());
    v_allowed := case tg_table_name
      when 'profiles'        then array['role', 'is_verified_buyer']
      when 'dealers'         then array['status', 'subscription_tier', 'is_verified', 'is_showcase', 'company_name', 'slug', 'vertical_focus']
      when 'listings'        then array['moderation_status', 'sale_mode', 'title', 'slug', 'dealer_id', 'price_usd', 'price_on_request',
                                        'deposit_amount_usd', 'hold_period_days', 'auction_end_time', 'starting_bid_usd', 'is_featured', 'is_showcase']
      when 'leads'           then array['admin_status', 'dealer_id', 'listing_id', 'lead_type', 'forwarded_at']
      when 'referral_deals'  then array['status', 'deal_type', 'dealer_id', 'lead_id', 'sale_price_usd', 'gross_commission_usd',
                                        'referral_share_rate', 'referral_payout_usd', 'lead_fee_gbp', 'closed_at', 'paid_at']
      when 'sponsors'        then array['name', 'slug', 'is_active', 'starts_at', 'ends_at', 'monthly_fee_gbp', 'target_url']
      when 'payments'        then array['status', 'kind', 'listing_id', 'amount_total', 'currency', 'needs_attention', 'hold_id']
      when 'auction_results' then array['outcome', 'status', 'winner_id', 'total_usd', 'invoice_number', 'paid_at', 'status_note']
    end;
    if v_allowed is null then
      return null;
    end if;
    -- profiles, payments and auction_results are always recorded, the others only for signed-in users.
    v_always := tg_table_name in ('profiles', 'payments', 'auction_results');
    if not v_always and v_uid is null then
      return null;
    end if;
    -- Internal writes by the auction engine (bids, close) are not dealer or admin edits.
    if tg_table_name = 'listings' and coalesce(current_setting('requestluxury.internal_write', true), '') = 'on' then
      return null;
    end if;
    if tg_table_name = 'leads' and tg_op = 'INSERT' then
      return null;
    end if;

    if tg_op <> 'INSERT' then v_old := to_jsonb(old); end if;
    if tg_op <> 'DELETE' then v_new := to_jsonb(new); end if;

    if tg_op = 'UPDATE' then
      select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
        from jsonb_each(v_new) as n where n.value is distinct from (v_old -> n.key);
    elsif tg_op = 'INSERT' then
      select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
        from jsonb_each(v_new) as n where n.value <> 'null'::jsonb;
    else
      select coalesce(array_agg(n.key order by n.key), '{}') into v_changed
        from jsonb_each(v_old) as n where n.value <> 'null'::jsonb;
    end if;

    select coalesce(array_agg(a.k order by a.k), '{}') into v_pick
      from unnest(v_allowed) as a(k) where a.k = any (v_changed);

    if tg_op = 'UPDATE' and (cardinality(v_changed) = 0 or (v_always and cardinality(v_pick) = 0)) then
      return null;
    end if;

    foreach v_key in array v_pick loop
      if v_old is not null then
        v_o := v_o || jsonb_build_object(v_key, case
          when jsonb_typeof(v_old -> v_key) = 'string' and char_length(v_old ->> v_key) > 200
            then to_jsonb(left(v_old ->> v_key, 200)) else v_old -> v_key end);
      end if;
      if v_new is not null then
        v_n := v_n || jsonb_build_object(v_key, case
          when jsonb_typeof(v_new -> v_key) = 'string' and char_length(v_new ->> v_key) > 200
            then to_jsonb(left(v_new ->> v_key, 200)) else v_new -> v_key end);
      end if;
    end loop;

    v_details := jsonb_build_object('changed', to_jsonb(v_changed));
    if tg_op <> 'INSERT' then v_details := v_details || jsonb_build_object('old', v_o); end if;
    if tg_op <> 'DELETE' then v_details := v_details || jsonb_build_object('new', v_n); end if;
    if pg_column_size(v_details) > 8000 then
      v_details := jsonb_build_object('changed', to_jsonb(v_changed));
    end if;

    if v_uid is not null then
      select * into v_actor from public.profiles p where p.id = v_uid;
    end if;

    insert into public.audit_log (actor_id, actor_email, actor_role, action, target_type, target_id, details)
    values (v_uid, v_actor.email, coalesce(v_actor.role, 'system'),
            tg_table_name || '.' || lower(tg_op), tg_table_name,
            left(coalesce(v_new ->> 'id', v_old ->> 'id'), 120), v_details);
  exception when others then
    raise warning 'audit_row_change skipped for %.%: %', tg_table_name, tg_op, sqlerrm;
  end;
  return null;
end;
$$;

drop trigger if exists audit_row_change on public.profiles;
create trigger audit_row_change after update on public.profiles
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.dealers;
create trigger audit_row_change after insert or update or delete on public.dealers
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.listings;
create trigger audit_row_change after insert or update or delete on public.listings
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.leads;
create trigger audit_row_change after update or delete on public.leads
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.referral_deals;
create trigger audit_row_change after insert or update or delete on public.referral_deals
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.sponsors;
create trigger audit_row_change after insert or update or delete on public.sponsors
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.payments;
create trigger audit_row_change after insert or update on public.payments
  for each row execute function public.audit_row_change();
drop trigger if exists audit_row_change on public.auction_results;
create trigger audit_row_change after insert or update on public.auction_results
  for each row execute function public.audit_row_change();

-- Admin events that do not change a table row (for example 'admin.mfa_verified').
create or replace function public.log_admin_action(
  p_action      text,
  p_target_type text default null,
  p_target_id   text default null,
  p_details     jsonb default '{}'::jsonb
)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_uid     uuid := (select auth.uid());
  v_actor   public.profiles;
  v_details jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can record this action' using errcode = '42501';
  end if;
  if p_action is null or p_action !~ '^[a-z0-9_.:-]{2,80}$' then
    raise exception 'Invalid audit action' using errcode = '22023';
  end if;

  select coalesce(jsonb_object_agg(e.key, case
           when jsonb_typeof(e.value) = 'string' and char_length(e.value #>> '{}') > 200
             then to_jsonb(left(e.value #>> '{}', 200)) else e.value end), '{}'::jsonb)
    into v_details
    from jsonb_each(case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end) as e;
  if pg_column_size(v_details) > 8000 then
    v_details := jsonb_build_object('truncated', true);
  end if;

  select * into v_actor from public.profiles p where p.id = v_uid;
  insert into public.audit_log (actor_id, actor_email, actor_role, action, target_type, target_id, details)
  values (v_uid, v_actor.email, coalesce(v_actor.role, 'system'), p_action,
          left(p_target_type, 60), left(p_target_id, 120), v_details);
end;
$$;

-- ----------------------------------------------------------------------------
-- 4. RPC functions (changed)
-- ----------------------------------------------------------------------------

-- 4.1 Create a lead from any public form and return its protected reference.
--     For WhatsApp clicks the dealer's number is released together with the
--     reference, so every introduction is on the 12-month audit trail first.
--     Only approved listings take enquiries, whoever calls. Signed-in members
--     are limited to 30 leads an hour. The fee tier is only shown to the platform.
create or replace function public.create_lead(
  p_lead_type   text,
  p_buyer_name  text,
  p_buyer_email text,
  p_buyer_phone text default null,
  p_message     text default null,
  p_listing_id  uuid default null,
  p_metadata    jsonb default '{}'::jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_lead     public.leads;
  v_whatsapp text;
  v_company  text;
  v_uid      uuid := (select auth.uid());
begin
  if public.request_role() = 'authenticated'
     and not public.rate_limit_hit('db:create_lead:' || coalesce(v_uid::text, 'anonymous'), 30, 3600) then
    raise exception 'Too many requests. Please wait a moment and try again.' using errcode = 'PT429';
  end if;

  if p_listing_id is not null and not exists (
       select 1 from public.listings l where l.id = p_listing_id and l.moderation_status = 'approved') then
    raise exception 'This listing is not available' using errcode = '22023';
  end if;

  if p_lead_type in ('whatsapp_click', 'deal_room_unlock') and p_listing_id is not null then
    select * into v_lead
      from public.leads l
     where l.listing_id = p_listing_id
       and l.lead_type = p_lead_type
       and l.buyer_email = lower(btrim(p_buyer_email))
       and l.created_at > now() - interval '24 hours'
     order by l.created_at desc
     limit 1;
  end if;

  if v_lead.id is null then
    insert into public.leads (lead_type, listing_id, buyer_name, buyer_email, buyer_phone, message, metadata)
    values (p_lead_type, p_listing_id, p_buyer_name, p_buyer_email,
            nullif(btrim(coalesce(p_buyer_phone, '')), ''),
            nullif(btrim(coalesce(p_message, '')), ''),
            coalesce(p_metadata, '{}'::jsonb))
    returning * into v_lead;
  end if;

  if v_lead.dealer_id is not null then
    select d.company_name,
           case when p_lead_type = 'whatsapp_click' and not d.is_showcase then d.whatsapp_number end
      into v_company, v_whatsapp
      from public.dealers d
     where d.id = v_lead.dealer_id and d.status = 'approved';
  end if;

  return jsonb_build_object(
    'id',                    v_lead.id,
    'reference',             v_lead.lead_reference_code,
    'protection_expires_at', v_lead.protection_expires_at,
    'lead_fee_tier_gbp',     case when public.is_privileged() or public.is_admin() then v_lead.lead_fee_tier_gbp else 0 end,
    'dealer_name',           v_company,
    'dealer_whatsapp',       v_whatsapp
  );
end;
$$;

-- 4.3 Self-serve dealer application with optional bulk inventory (max 200 rows).
--     Signed-in members may submit 3 applications a day.
create or replace function public.submit_dealer_application(
  p_application jsonb,
  p_listings    jsonb default '[]'::jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid    uuid := (select auth.uid());
  v_dealer public.dealers;
  v_count  int := 0;
begin
  if public.request_role() = 'authenticated'
     and not public.rate_limit_hit('db:dealer_apply:' || coalesce(v_uid::text, 'anonymous'), 3, 86400) then
    raise exception 'Too many requests. Please wait a moment and try again.' using errcode = 'PT429';
  end if;
  if jsonb_typeof(p_application) <> 'object' then
    raise exception 'Invalid application' using errcode = '22023';
  end if;
  if coalesce(jsonb_typeof(p_listings), 'null') <> 'array' or jsonb_array_length(p_listings) > 200 then
    raise exception 'A maximum of 200 listings can be submitted at once' using errcode = '22023';
  end if;

  insert into public.dealers (
    owner_id, company_name, slug, vertical_focus, country, city, contact_email, contact_name,
    whatsapp_number, website_url, logo_url, feed_url, rera_orn_number)
  values (
    v_uid,
    btrim(p_application ->> 'company_name'),
    public.slugify(p_application ->> 'company_name') || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6),
    nullif(p_application ->> 'vertical_focus', ''),
    btrim(p_application ->> 'country'),
    btrim(p_application ->> 'city'),
    lower(btrim(p_application ->> 'contact_email')),
    nullif(btrim(coalesce(p_application ->> 'contact_name', '')), ''),
    nullif(btrim(coalesce(p_application ->> 'whatsapp_number', '')), ''),
    nullif(btrim(coalesce(p_application ->> 'website_url', '')), ''),
    nullif(btrim(coalesce(p_application ->> 'logo_url', '')), ''),
    nullif(btrim(coalesce(p_application ->> 'feed_url', '')), ''),
    nullif(btrim(coalesce(p_application ->> 'rera_orn_number', '')), ''))
  returning * into v_dealer;

  if v_uid is not null then
    perform set_config('requestluxury.internal_write', 'on', true);
    update public.profiles set role = 'dealer' where id = v_uid and role = 'buyer';
    perform set_config('requestluxury.internal_write', 'off', true);
  end if;

  -- Listings pass through the moderation guard and land in 'pending_review'.
  insert into public.listings (
    dealer_id, title, slug, vertical, description, price_usd, display_currency, price_on_request,
    country, city, exact_address, property_status, trakheesi_permit_number, images, video_url, specs)
  select
    v_dealer.id,
    btrim(x.title),
    public.slugify(x.title) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8),
    x.vertical,
    x.description,
    x.price_usd,
    coalesce(nullif(x.display_currency, ''), 'USD'),
    coalesce(x.price_on_request, false),
    x.country,
    x.city,
    nullif(btrim(coalesce(x.exact_address, '')), ''),
    coalesce(nullif(x.property_status, ''), 'not_applicable'),
    nullif(btrim(coalesce(x.trakheesi_permit_number, '')), ''),
    coalesce((select array_agg(v) from jsonb_array_elements_text(
               case when jsonb_typeof(x.images) = 'array' then x.images else '[]'::jsonb end) as v), '{}'),
    nullif(btrim(coalesce(x.video_url, '')), ''),
    case when jsonb_typeof(x.specs) = 'object' then x.specs else '{}'::jsonb end
  from jsonb_to_recordset(p_listings) as x(
    title text, vertical text, description text, price_usd numeric, display_currency text,
    price_on_request boolean, country text, city text, exact_address text, property_status text,
    trakheesi_permit_number text, images jsonb, video_url text, specs jsonb);
  get diagnostics v_count = row_count;

  return jsonb_build_object('dealer_id', v_dealer.id, 'slug', v_dealer.slug, 'listings_received', v_count);
end;
$$;

-- ----------------------------------------------------------------------------
-- 5. Auctions: close, results, notifications, invoices
-- ----------------------------------------------------------------------------

-- A closed lot as JSON (the ClosedLot type in types/index.ts).
create or replace function public.auction_result_json(p_result public.auction_results, p_already_closed boolean)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'result_id',        p_result.id,
    'listing_id',       p_result.listing_id,
    'slug',             p_result.listing_slug,
    'title',            p_result.listing_title,
    'is_showcase',      p_result.is_showcase,
    'outcome',          p_result.outcome,
    'status',           p_result.status,
    'already_closed',   p_already_closed,
    'winner_id',        p_result.winner_id,
    'winner_email',     p_result.winner_email,
    'winner_name',      p_result.winner_name,
    'winner_paddle',    p_result.winner_paddle,
    'hammer_price_usd', p_result.hammer_price_usd,
    'premium_rate',     p_result.premium_rate,
    'premium_usd',      p_result.premium_usd,
    'vat_rate',         p_result.vat_rate,
    'vat_usd',          p_result.vat_usd,
    'total_usd',        p_result.total_usd,
    'invoice_number',   p_result.invoice_number,
    'payment_due_at',   p_result.payment_due_at,
    'closed_at',        p_result.closed_at);
$$;

create or replace function public.auction_close_args_check(p_premium_rate numeric, p_vat_rate numeric, p_payment_days int)
returns void language plpgsql immutable set search_path = '' as $$
begin
  if p_premium_rate is null or p_premium_rate < 0 or p_premium_rate > 0.5 then
    raise exception 'Invalid premium rate' using errcode = '22023';
  end if;
  if p_vat_rate is null or p_vat_rate < 0 or p_vat_rate > 0.25 then
    raise exception 'Invalid VAT rate' using errcode = '22023';
  end if;
  if p_payment_days is null or p_payment_days not between 1 and 60 then
    raise exception 'Invalid payment period' using errcode = '22023';
  end if;
end;
$$;

-- The close decision, shared by close_auction, close_due_auctions and the
-- back-fill. The caller holds the listing lock. The hammer price is the
-- highest auction_bids row (earliest on a tie), never the cached counters.
create or replace function public.auction_close_locked(
  p_listing      public.listings,
  p_premium_rate numeric,
  p_vat_rate     numeric,
  p_payment_days int,
  p_backfill     boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_result  public.auction_results;
  v_top     public.auction_bids;
  v_winner  public.profiles;
  v_outcome text;
  v_hammer  numeric := 0;
  v_premium numeric := 0;
  v_vat     numeric := 0;
  v_seq     bigint;
  v_invoice text;
  v_prev    text := current_setting('requestluxury.internal_write', true);
begin
  select * into v_result from public.auction_results r where r.listing_id = p_listing.id;
  if found then
    if p_listing.auction_closed_at is null then
      perform set_config('requestluxury.internal_write', 'on', true);
      update public.listings set auction_closed_at = v_result.closed_at where id = p_listing.id;
      perform set_config('requestluxury.internal_write', coalesce(v_prev, ''), true);
    end if;
    return public.auction_result_json(v_result, true);
  end if;

  select * into v_top
    from public.auction_bids b
   where b.listing_id = p_listing.id
   order by b.bid_amount_usd desc, b.created_at asc, b.id
   limit 1;

  if p_listing.is_showcase or p_listing.moderation_status <> 'approved' then
    v_outcome := 'void';
  elsif v_top.id is null then
    v_outcome := 'no_bids';
  elsif p_listing.reserve_price_usd > 0 and v_top.bid_amount_usd < p_listing.reserve_price_usd then
    v_outcome := 'reserve_not_met';
  else
    v_outcome := 'sold';
  end if;

  if v_outcome in ('sold', 'reserve_not_met') then
    v_hammer := v_top.bid_amount_usd;
    select * into v_winner from public.profiles p where p.id = v_top.bidder_id;
  end if;
  if v_outcome = 'sold' then
    v_premium := round(v_hammer * p_premium_rate, 2);
    v_vat     := round(v_premium * p_vat_rate, 2);
    v_seq     := nextval('public.invoice_number_seq');
    v_invoice := 'RLI-' || to_char(now(), 'YYYY') || '-' || lpad(v_seq::text, greatest(5, char_length(v_seq::text)), '0');
  end if;

  insert into public.auction_results (
    listing_id, listing_title, listing_slug, is_showcase, outcome, status,
    winner_id, winner_email, winner_name, winner_paddle,
    hammer_price_usd, premium_rate, premium_usd, vat_rate, vat_usd, total_usd,
    invoice_number, payment_due_at, closed_at, backfilled, winner_notified_at, admin_notified_at)
  values (
    p_listing.id, p_listing.title, p_listing.slug, p_listing.is_showcase, v_outcome,
    case v_outcome when 'sold' then 'awaiting_payment' when 'void' then 'cancelled' else v_outcome end,
    case when v_outcome in ('sold', 'reserve_not_met') then v_top.bidder_id end,
    v_winner.email, v_winner.full_name,
    case when v_outcome in ('sold', 'reserve_not_met') then v_top.bidder_paddle end,
    v_hammer, p_premium_rate, v_premium, p_vat_rate, v_vat,
    case when v_outcome = 'sold' then v_hammer + v_premium + v_vat else 0 end,
    v_invoice,
    case when v_outcome = 'sold' then now() + make_interval(days => p_payment_days) end,
    now(), coalesce(p_backfill, false),
    case when p_backfill or v_outcome in ('void', 'no_bids') then now() end,
    case when p_backfill then now() end)
  on conflict (listing_id) do nothing
  returning * into v_result;

  if v_result.id is null then
    select * into v_result from public.auction_results r where r.listing_id = p_listing.id;
    return public.auction_result_json(v_result, true);
  end if;

  perform set_config('requestluxury.internal_write', 'on', true);
  update public.listings set auction_closed_at = v_result.closed_at where id = p_listing.id;
  perform set_config('requestluxury.internal_write', coalesce(v_prev, ''), true);

  return public.auction_result_json(v_result, false);
end;
$$;

-- Close one lot (cron, lazy close in /api/bids and checkout). Re-checks under
-- the listing lock: returns null when the lot is not an auction or has not
-- ended (for example a late bid has just extended it).
create or replace function public.close_auction(
  p_listing_id   uuid,
  p_premium_rate numeric,
  p_vat_rate     numeric,
  p_payment_days int
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_listing public.listings;
  v_result  public.auction_results;
begin
  perform public.auction_close_args_check(p_premium_rate, p_vat_rate, p_payment_days);

  select * into v_listing from public.listings l where l.id = p_listing_id for update;
  if not found then
    return null;
  end if;
  if v_listing.auction_closed_at is not null then
    select * into v_result from public.auction_results r where r.listing_id = p_listing_id;
    if found then
      return public.auction_result_json(v_result, true);
    end if;
    return null;
  end if;
  if not v_listing.is_auction or v_listing.auction_end_time is null or v_listing.auction_end_time > now() then
    return null;
  end if;
  return public.auction_close_locked(v_listing, p_premium_rate, p_vat_rate, p_payment_days, false);
end;
$$;

-- Close every lot that has ended (any moderation status), oldest first.
-- Lots locked by another session are skipped and closed on the next run.
create or replace function public.close_due_auctions(
  p_premium_rate numeric,
  p_vat_rate     numeric,
  p_payment_days int,
  p_limit        int default 50
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_listing public.listings;
  v_lot     jsonb;
  v_out     jsonb := '[]'::jsonb;
begin
  perform public.auction_close_args_check(p_premium_rate, p_vat_rate, p_payment_days);
  for v_listing in
    select l.*
      from public.listings l
     where l.is_auction and l.auction_closed_at is null and l.auction_end_time <= now()
     order by l.auction_end_time, l.id
     limit greatest(1, least(coalesce(p_limit, 50), 500))
       for update skip locked
  loop
    v_lot := public.auction_close_locked(v_listing, p_premium_rate, p_vat_rate, p_payment_days, false);
    if v_lot is not null and not coalesce((v_lot ->> 'already_closed')::boolean, false) then
      v_out := v_out || jsonb_build_array(v_lot);
    end if;
  end loop;
  return v_out;
end;
$$;

-- Results that still need the winner email or the admin summary, oldest first.
create or replace function public.pending_auction_notifications(p_limit int default 50)
returns jsonb language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_agg(
           public.auction_result_json(s.r, true) || jsonb_build_object(
             'winner_notice_due', (s.r).winner_notified_at is null and (s.r).outcome in ('sold', 'reserve_not_met')
                                  and (s.r).winner_email is not null,
             'admin_notice_due',  (s.r).admin_notified_at is null)
           order by (s.r).closed_at, (s.r).id), '[]'::jsonb)
  from (
    select r
      from public.auction_results r
     where (r.winner_notified_at is null and r.outcome in ('sold', 'reserve_not_met') and r.winner_email is not null)
        or r.admin_notified_at is null
     order by r.closed_at, r.id
     limit greatest(1, least(coalesce(p_limit, 50), 500))
  ) s;
$$;

-- One-off close of every lot that ended before cut-over, with the rates in
-- force before Phase 1 (premium 6%, no VAT, 7 days). No email is sent for
-- these: both notices are marked done. A lot already settled through Stripe
-- is marked paid.
create or replace function public.backfill_auction_results(p_cutover timestamptz)
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_listing public.listings;
  v_lot     jsonb;
  v_payment public.payments;
  v_count   int := 0;
begin
  if p_cutover is null then
    raise exception 'A cut-over time is required' using errcode = '22023';
  end if;
  for v_listing in
    select l.*
      from public.listings l
     where l.is_auction and l.auction_closed_at is null and l.auction_end_time <= p_cutover
     order by l.auction_end_time, l.id
       for update
  loop
    v_lot := public.auction_close_locked(v_listing, 0.06, 0, 7, true);
    if v_lot is null or coalesce((v_lot ->> 'already_closed')::boolean, false) then
      continue;
    end if;
    v_count := v_count + 1;
    if v_lot ->> 'outcome' = 'sold' then
      select p.* into v_payment
        from public.payments p
       where p.kind = 'auction_settlement' and p.listing_id = v_listing.id and p.status = 'paid'
       order by p.updated_at desc
       limit 1;
      if found then
        update public.auction_results
           set status = 'paid', paid_at = coalesce(v_payment.updated_at, now()), payment_id = v_payment.id
         where id = (v_lot ->> 'result_id')::uuid;
      end if;
    end if;
  end loop;
  return v_count;
end;
$$;

-- Admin (aal2 after lockdown) records an off-line settlement or cancels a result.
create or replace function public.admin_set_auction_result_status(p_result_id uuid, p_status text, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_listing_id uuid;
  v_result     public.auction_results;
  v_note       text := btrim(coalesce(p_note, ''));
  v_prev       text := current_setting('requestluxury.internal_write', true);
  v_line       text;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can change an auction result' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('paid', 'cancelled') then
    raise exception 'Choose paid or cancelled' using errcode = '22023';
  end if;
  if char_length(v_note) not between 3 and 500 then
    raise exception 'Please add a note of 3 to 500 characters' using errcode = '22023';
  end if;

  -- Lock order: the listing first, then the result.
  select r.listing_id into v_listing_id from public.auction_results r where r.id = p_result_id;
  if not found then
    raise exception 'Auction result not found' using errcode = '22023';
  end if;
  if v_listing_id is not null then
    perform 1 from public.listings l where l.id = v_listing_id for update;
  end if;
  select * into v_result from public.auction_results r where r.id = p_result_id for update;
  if v_result.status not in ('awaiting_payment', 'reserve_not_met') then
    raise exception 'This result can no longer be changed' using errcode = '22023';
  end if;
  -- A lot below its reserve has no frozen premium, VAT or invoice, so it cannot be marked paid.
  if p_status = 'paid' and v_result.status = 'reserve_not_met' then
    raise exception 'A lot whose reserve was not met cannot be marked paid' using errcode = '22023';
  end if;

  -- A cancelled result ends the winner's open settlement reservation, so it cannot be paid later.
  if p_status = 'cancelled' and v_listing_id is not null then
    update public.listing_holds h
       set status = 'released', released_at = now()
     where h.listing_id = v_listing_id and h.status = 'active' and h.kind = 'auction_settlement';
  end if;

  update public.auction_results
     set status      = p_status,
         status_note = v_note,
         paid_at     = case when p_status = 'paid' then now() else paid_at end
   where id = p_result_id
  returning * into v_result;

  if p_status = 'paid' and v_listing_id is not null then
    v_line := 'Auction result marked paid off-line on ' || to_char(now(), 'YYYY-MM-DD') || '.';
    perform set_config('requestluxury.internal_write', 'on', true);
    update public.listings l
       set moderation_status = 'archived',
           admin_notes = case when nullif(btrim(coalesce(l.admin_notes, '')), '') is null then v_line
                              else l.admin_notes || E'\n' || v_line end
     where l.id = v_listing_id;
    perform set_config('requestluxury.internal_write', coalesce(v_prev, ''), true);
  end if;

  perform public.log_admin_action('auction_results.status_set', 'auction_results', p_result_id::text,
                                  jsonb_build_object('status', p_status, 'note', v_note));
  return public.auction_result_json(v_result, true);
end;
$$;

-- The invoice of a sold lot, for its winner or an admin.
create or replace function public.my_invoice(p_invoice_number text)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'invoice_number',   r.invoice_number,
    'issued_at',        r.closed_at,
    'payment_due_at',   r.payment_due_at,
    'status',           r.status,
    'listing',          jsonb_build_object('id', r.listing_id, 'title', r.listing_title, 'slug', r.listing_slug),
    'buyer',            jsonb_build_object('name', r.winner_name, 'email', r.winner_email, 'paddle', r.winner_paddle),
    'hammer_price_usd', r.hammer_price_usd,
    'premium_rate',     r.premium_rate,
    'premium_usd',      r.premium_usd,
    'vat_rate',         r.vat_rate,
    'vat_usd',          r.vat_usd,
    'total_usd',        r.total_usd,
    'paid_at',          r.paid_at)
  from public.auction_results r
  where r.invoice_number = p_invoice_number
    and r.outcome = 'sold'
    and (r.winner_id = (select auth.uid()) or public.is_admin());
$$;

-- 4.5 Live auction state for the realtime auction box (safe for visitors).
--     After close it carries the result. The amounts due are shown to the
--     winner only. A closed lot stays visible even if no longer approved,
--     so its winner can settle.
create or replace function public.auction_state(p_listing_id uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'listing_id',              l.id,
    'starting_bid_usd',        l.starting_bid_usd,
    'current_highest_bid_usd', l.current_highest_bid_usd,
    'bid_count',               l.bid_count,
    'auction_end_time',        l.auction_end_time,
    'minimum_next_bid_usd',    public.minimum_next_bid(l.starting_bid_usd, l.current_highest_bid_usd, l.bid_count),
    'has_reserve',             l.has_reserve,
    'reserve_met',             l.reserve_met,
    'ended',                   (r.id is not null or l.auction_end_time <= now()),
    'server_time',             now(),
    'is_verified_buyer',       coalesce((select p.is_verified_buyer from public.profiles p where p.id = (select auth.uid())), false),
    'my_paddle',               (select b.bidder_paddle from public.auction_bids b
                                 where b.listing_id = l.id and b.bidder_id = (select auth.uid()) limit 1),
    'i_am_highest',            coalesce((select b.bidder_id = (select auth.uid()) from public.auction_bids b
                                 where b.listing_id = l.id order by b.bid_amount_usd desc, b.created_at asc limit 1), false),
    'recent_bids',             coalesce((select jsonb_agg(x) from (
                                 select b.bidder_paddle, b.bid_amount_usd, b.created_at
                                   from public.auction_bids b
                                  where b.listing_id = l.id
                                  order by b.bid_amount_usd desc
                                  limit 8) x), '[]'::jsonb),
    'closed',                  r.id is not null,
    'outcome',                 r.outcome,
    'is_showcase',             l.is_showcase,
    'i_am_winner',             coalesce(w.is_winner, false),
    'invoice_number',          case when w.is_winner then r.invoice_number end,
    'settlement_status',       case when w.is_winner then r.status end,
    'premium_usd',             case when w.is_winner then r.premium_usd end,
    'vat_usd',                 case when w.is_winner then r.vat_usd end,
    'total_usd',               case when w.is_winner then r.total_usd end,
    'payment_due_at',          case when w.is_winner then r.payment_due_at end
  )
  from public.listings l
  left join public.auction_results r on r.listing_id = l.id
  cross join lateral (
    select (r.id is not null and r.outcome = 'sold' and r.winner_id = (select auth.uid())) as is_winner
  ) w
  where l.id = p_listing_id
    and ((l.moderation_status = 'approved' and l.is_auction) or r.id is not null);
$$;

-- 4.6 A member's own bidding activity, with the result once the lot has
--     closed (or the result close would give, once it has ended).
create or replace function public.my_bids()
returns jsonb language sql stable security definer set search_path = '' as $$
  with me as (
    select (select auth.uid()) as uid
  ),
  mine as (
    select b.listing_id, max(b.bid_amount_usd) as my_highest, min(b.bidder_paddle) as paddle
      from public.auction_bids b, me
     where b.bidder_id = me.uid
     group by b.listing_id
  ),
  base as (
    select l.id as listing_id, l.title, l.slug, l.images[1] as image,
           l.current_highest_bid_usd, l.auction_end_time, l.is_showcase, l.has_reserve,
           l.reserve_price_usd, l.moderation_status,
           m.my_highest, m.paddle, me.uid,
           top.bidder_id as top_bidder, top.bid_amount_usd as top_amount,
           r.id as result_id, r.outcome, r.status as result_status, r.winner_id,
           r.invoice_number, r.payment_due_at, r.hammer_price_usd
      from mine m
      cross join me
      join public.listings l on l.id = m.listing_id
      left join lateral (
        select b.bidder_id, b.bid_amount_usd
          from public.auction_bids b
         where b.listing_id = l.id
         order by b.bid_amount_usd desc, b.created_at asc, b.id
         limit 1
      ) top on true
      left join public.auction_results r on r.listing_id = l.id
  ),
  shaped as (
    select x.*,
           (x.result_id is not null) as closed,
           (x.result_id is not null or x.auction_end_time <= now()) as ended,
           coalesce(x.top_bidder = x.uid, false) as is_top,
           (x.result_id is not null and x.outcome = 'sold' and x.winner_id = x.uid) as won_closed
      from base x
  )
  select coalesce(jsonb_agg(jsonb_build_object(
           'listing_id',              s.listing_id,
           'title',                   s.title,
           'slug',                    s.slug,
           'image',                   s.image,
           'current_highest_bid_usd', s.current_highest_bid_usd,
           'auction_end_time',        s.auction_end_time,
           'my_highest_bid_usd',      s.my_highest,
           'paddle',                  s.paddle,
           'i_am_highest',            s.is_top,
           'is_showcase',             s.is_showcase,
           'has_reserve',             s.has_reserve,
           'reserve_met',             s.has_reserve and coalesce(
                                        case when s.closed then s.hammer_price_usd else s.top_amount end, 0) >= s.reserve_price_usd,
           'ended',                   s.ended,
           'closed',                  s.closed,
           'status',                  case
             when s.closed then case
               when s.outcome = 'void' or s.result_status = 'cancelled' then 'void'
               when s.winner_id = s.uid and s.outcome = 'sold' then 'won'
               when s.winner_id = s.uid and s.outcome = 'reserve_not_met' then 'reserve_not_met'
               else 'lost' end
             when s.ended then case
               when s.is_showcase or s.moderation_status <> 'approved' then 'void'
               when s.is_top and (s.reserve_price_usd <= 0 or s.top_amount >= s.reserve_price_usd) then 'won'
               when s.is_top then 'reserve_not_met'
               else 'lost' end
             when s.is_top then 'leading'
             else 'outbid' end,
           'invoice_number',          case when s.won_closed and s.result_status in ('awaiting_payment', 'paid') then s.invoice_number end,
           'payment_status',          case when s.won_closed and s.result_status in ('awaiting_payment', 'paid') then s.result_status end,
           'payment_due_at',          case when s.won_closed and s.result_status in ('awaiting_payment', 'paid') then s.payment_due_at end
         ) order by s.auction_end_time desc nulls last), '[]'::jsonb)
  from shaped s;
$$;

-- ----------------------------------------------------------------------------
-- 6. Holds, checkout settlement and the Stripe event ledger
-- ----------------------------------------------------------------------------

-- Reserve an item for one buyer before a Stripe session is opened.
-- PT409 = reserved by someone else (detail: ISO expiry, empty while a bank
-- transfer is pending), PT410 = sold, PT429 = this email already holds another item.
create or replace function public.reserve_listing(
  p_listing_id  uuid,
  p_kind        text,
  p_buyer_email text,
  p_buyer_id    uuid default null,
  p_minutes     int default 40
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_email   text := lower(btrim(coalesce(p_buyer_email, '')));
  v_listing public.listings;
  v_result  public.auction_results;
  v_hold    public.listing_holds;
  v_mode    text;
begin
  if v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' or char_length(v_email) > 320 then
    raise exception 'Please enter a valid email address.' using errcode = '22023';
  end if;
  if p_kind is null or p_kind not in ('direct_buy', 'hold_deposit', 'auction_settlement') then
    raise exception 'This payment option is not available for this listing.' using errcode = '22023';
  end if;
  if p_minutes is null or p_minutes not between 1 and 180 then
    raise exception 'Invalid reservation period' using errcode = '22023';
  end if;

  select * into v_listing from public.listings l where l.id = p_listing_id for update;
  if not found then
    raise exception 'This listing is no longer available.' using errcode = '22023';
  end if;
  v_mode := case p_kind when 'auction_settlement' then 'timed_auction' else p_kind end;
  if v_listing.sale_mode <> v_mode then
    raise exception 'This payment option is not available for this listing.' using errcode = '22023';
  end if;

  if exists (select 1 from public.listing_holds h
              where h.listing_id = p_listing_id and h.status = 'converted'
                and h.kind in ('direct_buy', 'auction_settlement')) then
    raise exception 'This item has been sold.' using errcode = 'PT410';
  end if;

  if p_kind = 'auction_settlement' then
    -- Results only change under the listing lock, which this session holds.
    select * into v_result from public.auction_results r where r.listing_id = p_listing_id;
    if found and v_result.status = 'paid' then
      raise exception 'This item has been sold.' using errcode = 'PT410';
    end if;
    if not found or v_result.status <> 'awaiting_payment' or p_buyer_id is null
       or v_result.winner_id is distinct from p_buyer_id then
      raise exception 'Only the winning bidder can settle this lot.' using errcode = '42501';
    end if;
  elsif v_listing.moderation_status <> 'approved' then
    raise exception 'This listing is no longer available.' using errcode = '22023';
  end if;

  -- Expired holds of this item end now. A bank transfer that has been started keeps the item
  -- reserved for 14 days at most (the same limit is in release_expired_holds and listing_availability).
  update public.listing_holds h
     set status = 'released', released_at = now()
   where h.listing_id = p_listing_id and h.status = 'active'
     and ((h.payment_pending_at is null and h.expires_at is not null and h.expires_at < now())
          or h.payment_pending_at < now() - interval '14 days');

  select * into v_hold from public.listing_holds h
   where h.listing_id = p_listing_id and h.status = 'active'
     for update;
  if found then
    if v_hold.buyer_email = v_email and v_hold.kind = p_kind
       and (v_hold.buyer_id is null or v_hold.buyer_id is not distinct from p_buyer_id) then
      return jsonb_build_object(
        'hold_id', v_hold.id, 'expires_at', v_hold.expires_at, 'created_at', v_hold.created_at,
        'existing', true, 'stripe_session_id', v_hold.stripe_session_id);
    end if;
    raise exception 'This item is reserved by another buyer.' using errcode = 'PT409',
      detail = coalesce(to_char(v_hold.expires_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '');
  end if;

  if p_kind in ('direct_buy', 'hold_deposit') and exists (
       select 1 from public.listing_holds h
        where h.buyer_email = v_email and h.status = 'active' and h.listing_id <> p_listing_id
          and h.kind in ('direct_buy', 'hold_deposit')
          and h.deposit_paid_at is null
          and ((h.payment_pending_at is null and h.expires_at > now())
               or h.payment_pending_at >= now() - interval '14 days')) then
    raise exception 'You already have another item reserved. Please complete that payment first, or try again once its reservation ends.'
      using errcode = 'PT429';
  end if;

  begin
    insert into public.listing_holds (listing_id, kind, buyer_email, buyer_id, expires_at)
    values (p_listing_id, p_kind, v_email, p_buyer_id, now() + make_interval(mins => p_minutes))
    returning * into v_hold;
  exception when unique_violation then
    raise exception 'This item is reserved by another buyer.' using errcode = 'PT409', detail = '';
  end;

  return jsonb_build_object(
    'hold_id', v_hold.id, 'expires_at', v_hold.expires_at, 'created_at', v_hold.created_at,
    'existing', false, 'stripe_session_id', null);
end;
$$;

-- Attach the Stripe session to a new hold, once. The hold then ends 5 minutes after the session.
create or replace function public.attach_hold_session(p_hold_id uuid, p_session_id text, p_session_expires_at timestamptz)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_session_id is null or btrim(p_session_id) = '' or p_session_expires_at is null then
    raise exception 'A session id and expiry are required' using errcode = '22023';
  end if;
  update public.listing_holds h
     set stripe_session_id = p_session_id,
         expires_at        = p_session_expires_at + interval '5 minutes'
   where h.id = p_hold_id and h.status = 'active' and h.stripe_session_id is null;
  return found;
exception when unique_violation then
  return false;
end;
$$;

create or replace function public.release_listing_hold(p_hold_id uuid)
returns void language sql security definer set search_path = '' as $$
  update public.listing_holds
     set status = 'released', released_at = now()
   where id = p_hold_id and status = 'active';
$$;

create or replace function public.release_expired_holds()
returns int language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  update public.listing_holds h
     set status = 'released', released_at = now()
   where h.status = 'active'
     and ((h.payment_pending_at is null and h.expires_at < now())
          or h.payment_pending_at < now() - interval '14 days');
  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- An admin (aal2) ends a reservation by hand, with a note, for example a bank transfer that
-- will not arrive. The release is recorded in the audit log. Money is never moved here.
create or replace function public.admin_release_listing_hold(p_hold_id uuid, p_note text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_note       text := btrim(coalesce(p_note, ''));
  v_listing_id uuid;
  v_hold       public.listing_holds;
begin
  if not public.is_admin() then
    raise exception 'Only an administrator can release a reservation' using errcode = '42501';
  end if;
  if char_length(v_note) not between 3 and 500 then
    raise exception 'Please add a note of 3 to 500 characters' using errcode = '22023';
  end if;
  select h.listing_id into v_listing_id from public.listing_holds h where h.id = p_hold_id;
  if not found then
    raise exception 'Reservation not found' using errcode = '22023';
  end if;
  -- Lock order: the listing first, then the hold.
  perform 1 from public.listings l where l.id = v_listing_id for update;
  update public.listing_holds h
     set status = 'released', released_at = now()
   where h.id = p_hold_id and h.status = 'active'
  returning * into v_hold;
  if v_hold.id is null then
    raise exception 'This reservation has already ended' using errcode = '22023';
  end if;
  perform public.log_admin_action('listing_holds.release', 'listing_holds', p_hold_id::text,
                                  jsonb_build_object('note', v_note, 'kind', v_hold.kind, 'listing_id', v_hold.listing_id,
                                                     'stripe_session_id', v_hold.stripe_session_id,
                                                     'payment_pending', v_hold.payment_pending_at is not null,
                                                     'deposit_paid', v_hold.deposit_paid_at is not null));
  return jsonb_build_object('hold_id', v_hold.id, 'status', v_hold.status, 'stripe_session_id', v_hold.stripe_session_id);
end;
$$;

-- Public availability of an item: sold, reserved (until when) or available.
create or replace function public.listing_availability(p_listing_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_listing public.listings;
  v_hold    public.listing_holds;
begin
  select * into v_listing from public.listings l where l.id = p_listing_id;
  if not found then
    return null;
  end if;
  if exists (select 1 from public.listing_holds h
              where h.listing_id = p_listing_id and h.status = 'converted'
                and h.kind in ('direct_buy', 'auction_settlement'))
     or exists (select 1 from public.auction_results r where r.listing_id = p_listing_id and r.status = 'paid') then
    return jsonb_build_object('status', 'sold', 'reserved_until', null);
  end if;
  if v_listing.moderation_status <> 'approved' then
    return null;
  end if;
  select * into v_hold from public.listing_holds h
   where h.listing_id = p_listing_id and h.status = 'active'
     and ((h.payment_pending_at is null and h.expires_at > now())
          or h.payment_pending_at >= now() - interval '14 days');
  if found then
    return jsonb_build_object('status', 'reserved',
      'reserved_until', case when v_hold.payment_pending_at is null then v_hold.expires_at end);
  end if;
  return jsonb_build_object('status', 'available', 'reserved_until', null);
end;
$$;

-- Record a Stripe Checkout session outcome and apply every database side
-- effect in one transaction (lock order: payment, listing, hold, result).
-- Emails are not sent here: the webhook claims each one after this returns.
create or replace function public.apply_checkout_session(
  p_session_id        text,
  p_payment_intent_id text,
  p_outcome           text,
  p_metadata          jsonb,
  p_buyer_email       text,
  p_amount_total      numeric,
  p_currency          text
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  c_uuid       constant text := '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
  v_meta       jsonb := case when jsonb_typeof(p_metadata) = 'object' then p_metadata else '{}'::jsonb end;
  v_kind       text := v_meta ->> 'kind';
  v_listing_id uuid;
  v_dealer_id  uuid;
  v_hold_meta  uuid;
  v_reference  text := left(nullif(btrim(coalesce(v_meta ->> 'lead_reference', '')), ''), 60);
  v_tier       text := v_meta ->> 'tier';
  v_email      text := nullif(lower(btrim(coalesce(p_buyer_email, ''))), '');
  v_payment    public.payments;
  v_payment_id uuid;
  v_prev       text;
  v_changed    boolean := false;
  v_listing    public.listings;
  v_hold       public.listing_holds;
  v_other      boolean := false;
  v_sold_else  boolean := false;
  v_conflict   boolean := false;
  v_sale       boolean := false;
  v_refunded   boolean := false;
  v_unsettled  boolean := false;
  v_note       text;
  v_iw         text := current_setting('requestluxury.internal_write', true);
begin
  if p_session_id is null or btrim(p_session_id) = '' or char_length(p_session_id) > 255 then
    raise exception 'Invalid checkout session' using errcode = '22023';
  end if;
  if p_outcome is null or p_outcome not in ('paid', 'pending', 'failed', 'expired') then
    raise exception 'Invalid checkout outcome' using errcode = '22023';
  end if;
  if v_kind is null or v_kind not in ('showroom_deposit', 'hold_deposit', 'direct_buy', 'auction_settlement', 'dealer_subscription') then
    return jsonb_build_object('ignored', true, 'payment_id', null, 'kind', null, 'listing_id', null,
      'listing_title', null, 'previous_status', null, 'status', null, 'changed', false,
      'hold', null, 'needs_attention', null);
  end if;
  if (v_meta ->> 'listing_id') ~ c_uuid then v_listing_id := (v_meta ->> 'listing_id')::uuid; end if;
  if (v_meta ->> 'dealer_id') ~ c_uuid then v_dealer_id := (v_meta ->> 'dealer_id')::uuid; end if;
  if (v_meta ->> 'hold_id') ~ c_uuid then v_hold_meta := (v_meta ->> 'hold_id')::uuid; end if;

  -- 1. The payment row.
  insert into public.payments (stripe_session_id, stripe_payment_intent_id, kind, listing_id, dealer_id,
                               lead_reference_code, buyer_email, amount_total, currency, status, metadata)
  values (p_session_id, nullif(btrim(coalesce(p_payment_intent_id, '')), ''), v_kind, v_listing_id, v_dealer_id,
          v_reference, v_email, coalesce(p_amount_total, 0), coalesce(nullif(lower(btrim(coalesce(p_currency, ''))), ''), 'gbp'),
          p_outcome, v_meta)
  on conflict (stripe_session_id) do nothing
  returning * into v_payment;

  if v_payment.id is not null then
    v_changed := true;
  else
    select * into v_payment from public.payments p where p.stripe_session_id = p_session_id for update;
    v_prev := v_payment.status;
    if v_prev <> p_outcome and public.payment_status_allowed(v_prev, p_outcome) then
      update public.payments p
         set status                   = p_outcome,
             stripe_payment_intent_id = coalesce(nullif(btrim(coalesce(p_payment_intent_id, '')), ''), p.stripe_payment_intent_id),
             buyer_email              = coalesce(v_email, p.buyer_email),
             amount_total             = coalesce(p_amount_total, p.amount_total),
             currency                 = coalesce(nullif(lower(btrim(coalesce(p_currency, ''))), ''), p.currency),
             metadata                 = v_meta
       where p.id = v_payment.id
      returning * into v_payment;
      v_changed := true;
    elsif v_payment.stripe_payment_intent_id is null and nullif(btrim(coalesce(p_payment_intent_id, '')), '') is not null then
      update public.payments p set stripe_payment_intent_id = btrim(p_payment_intent_id)
       where p.id = v_payment.id
      returning * into v_payment;
    end if;
  end if;
  v_payment_id := v_payment.id;
  v_kind       := v_payment.kind;
  v_listing_id := coalesce(v_payment.listing_id, v_listing_id);
  v_reference  := coalesce(v_payment.lead_reference_code, v_reference);
  -- A refund Stripe reported before this payment was recorded (record_charge_refund): the
  -- payment is recorded as refunded and sells or reserves nothing.
  v_refunded := v_changed and p_outcome = 'paid' and v_payment.stripe_payment_intent_id is not null
                and exists (select 1 from public.stripe_refunds s where s.payment_intent_id = v_payment.stripe_payment_intent_id);

  -- 2. The listing.
  if v_listing_id is not null then
    select * into v_listing from public.listings l where l.id = v_listing_id for update;
  end if;

  -- 3. The hold: by session, else by the hold id in the (Stripe-signed) metadata.
  if v_kind in ('direct_buy', 'hold_deposit', 'auction_settlement') and v_listing.id is not null then
    select * into v_hold from public.listing_holds h
     where h.stripe_session_id = p_session_id and h.listing_id = v_listing.id
       for update;
    if v_hold.id is null and v_hold_meta is not null then
      select * into v_hold from public.listing_holds h
       where h.id = v_hold_meta and h.listing_id = v_listing.id
         for update;
    end if;
    v_sold_else := exists (select 1 from public.listing_holds h
                            where h.listing_id = v_listing.id and h.id is distinct from v_hold.id
                              and h.status = 'converted' and h.kind in ('direct_buy', 'auction_settlement'))
                or exists (select 1 from public.auction_results r
                            where r.listing_id = v_listing.id and r.status = 'paid'
                              and r.payment_id is distinct from v_payment_id);
    v_other := v_sold_else
            or exists (select 1 from public.listing_holds h
                        where h.listing_id = v_listing.id and h.id is distinct from v_hold.id and h.status = 'active');
    -- A settlement for a lot whose result is no longer awaiting payment (for example cancelled by an admin).
    v_unsettled := v_kind = 'auction_settlement'
               and exists (select 1 from public.auction_results r
                            where r.listing_id = v_listing.id and r.status not in ('awaiting_payment', 'paid'));
  end if;

  if v_changed and v_refunded and v_kind in ('direct_buy', 'hold_deposit', 'auction_settlement') and v_listing.id is not null then
    -- Refunded already: end this buyer's hold, sell nothing.
    if v_hold.id is not null and v_hold.status = 'active'
       and (v_hold.stripe_session_id is null or v_hold.stripe_session_id = p_session_id) then
      update public.listing_holds h
         set status = 'released', released_at = now()
       where h.id = v_hold.id
      returning * into v_hold;
    end if;
    if v_hold.id is not null then
      update public.payments p set hold_id = v_hold.id
       where p.id = v_payment_id and p.hold_id is distinct from v_hold.id;
    end if;

  elsif v_changed and v_kind in ('direct_buy', 'hold_deposit', 'auction_settlement') and v_listing.id is not null then
    if p_outcome = 'paid' and v_kind in ('direct_buy', 'auction_settlement') then
      if v_hold.id is not null then
        if v_hold.status = 'converted' and v_hold.stripe_session_id = p_session_id then
          null;  -- already settled by this session
        elsif v_hold.status in ('active', 'released') and not v_other and not v_unsettled
              and (v_hold.stripe_session_id is null or v_hold.stripe_session_id = p_session_id) then
          update public.listing_holds h
             set status = 'converted', converted_at = now(), released_at = null,
                 stripe_session_id = coalesce(h.stripe_session_id, p_session_id)
           where h.id = v_hold.id
          returning * into v_hold;
          v_sale := true;
        else
          v_conflict := true;
        end if;
      elsif v_other or v_unsettled or v_listing.moderation_status = 'archived' then
        -- A session without a hold (opened before holds existed) for an item that is already
        -- sold, archived or reserved by another buyer.
        v_conflict := true;
      else
        -- A session opened before holds existed: the sale is recorded as a converted hold, so
        -- any later payment for the same item is flagged rather than sold twice.
        insert into public.listing_holds (listing_id, kind, status, buyer_email, stripe_session_id, converted_at)
        values (v_listing.id, v_kind, 'converted', coalesce(v_email, lower(v_payment.buyer_email), 'unknown'), p_session_id, now())
        returning * into v_hold;
        v_sale := true;
      end if;

      if v_sale then
        v_note := 'Sold through Stripe checkout ' || p_session_id || ' on ' || to_char(now(), 'YYYY-MM-DD') || '.';
        perform set_config('requestluxury.internal_write', 'on', true);
        update public.listings l
           set moderation_status = 'archived',
               admin_notes = case when nullif(btrim(coalesce(l.admin_notes, '')), '') is null then v_note
                                  else l.admin_notes || E'\n' || v_note end
         where l.id = v_listing.id;
        perform set_config('requestluxury.internal_write', coalesce(v_iw, ''), true);
        if v_kind = 'auction_settlement' then
          update public.auction_results r
             set status = 'paid', paid_at = now(), payment_id = v_payment_id
           where r.listing_id = v_listing.id and r.status = 'awaiting_payment';
        end if;
      end if;

    elsif p_outcome = 'paid' and v_kind = 'hold_deposit' then
      if v_hold.id is not null and v_hold.status in ('active', 'released') and not v_other
         and (v_hold.stripe_session_id is null or v_hold.stripe_session_id = p_session_id) then
        update public.listing_holds h
           set status = 'active', released_at = null, deposit_paid_at = now(), payment_pending_at = null,
               expires_at = now() + make_interval(days => v_listing.hold_period_days),
               stripe_session_id = coalesce(h.stripe_session_id, p_session_id)
         where h.id = v_hold.id
        returning * into v_hold;
      elsif v_hold.id is null and not v_other and v_listing.moderation_status <> 'archived' then
        -- A deposit session opened before holds existed: reserve the item for its buyer now.
        insert into public.listing_holds (listing_id, kind, buyer_email, stripe_session_id, expires_at, deposit_paid_at)
        values (v_listing.id, 'hold_deposit', coalesce(v_email, lower(v_payment.buyer_email), 'unknown'), p_session_id,
                now() + make_interval(days => v_listing.hold_period_days), now())
        returning * into v_hold;
      else
        v_conflict := true;
      end if;

    elsif p_outcome = 'pending' then
      if v_hold.id is not null and v_hold.status = 'active'
         and (v_hold.stripe_session_id is null or v_hold.stripe_session_id = p_session_id) then
        update public.listing_holds h
           set payment_pending_at = now(), expires_at = null,
               stripe_session_id = coalesce(h.stripe_session_id, p_session_id)
         where h.id = v_hold.id
        returning * into v_hold;
      end if;

    else  -- failed or expired
      if v_hold.id is not null and v_hold.status = 'active'
         and (v_hold.stripe_session_id is null or v_hold.stripe_session_id = p_session_id) then
        update public.listing_holds h
           set status = 'released', released_at = now()
         where h.id = v_hold.id
        returning * into v_hold;
      end if;
    end if;

    if v_conflict then
      update public.payments p
         set needs_attention = 'double_sale_refund_required', hold_id = coalesce(v_hold.id, p.hold_id)
       where p.id = v_payment_id;
    elsif v_hold.id is not null then
      update public.payments p set hold_id = v_hold.id
       where p.id = v_payment_id and p.hold_id is distinct from v_hold.id;
    end if;
  end if;

  -- 4. Lead status and dealer plan (paid only, never on a conflict or after a refund).
  if v_changed and p_outcome = 'paid' and not v_conflict and not v_refunded then
    if v_reference is not null then
      update public.leads l
         set admin_status = case when v_kind = 'hold_deposit' then 'new' else 'closed_won' end
       where l.lead_reference_code = v_reference and l.admin_status <> 'archived';
    end if;
    if v_kind = 'dealer_subscription' and v_tier in ('pro', 'elite') and coalesce(v_payment.dealer_id, v_dealer_id) is not null then
      update public.dealers d set subscription_tier = v_tier where d.id = coalesce(v_payment.dealer_id, v_dealer_id);
    end if;
  end if;

  if v_refunded then
    update public.payments p set status = 'refunded' where p.id = v_payment_id and p.status = 'paid';
  end if;

  select * into v_payment from public.payments p where p.id = v_payment_id;
  return jsonb_build_object(
    'ignored',         false,
    'payment_id',      v_payment.id,
    'kind',            v_kind,
    'listing_id',      v_listing_id,
    'listing_title',   v_listing.title,
    'previous_status', v_prev,
    'status',          v_payment.status,
    'changed',         v_changed,
    'hold',            case when v_kind in ('direct_buy', 'hold_deposit', 'auction_settlement') then
                         jsonb_build_object('hold_id', v_hold.id, 'status', v_hold.status, 'conflict', v_conflict) end,
    'needs_attention', v_payment.needs_attention);
end;
$$;

-- Record a full refund reported by Stripe (charge.refunded). The refund is kept in
-- stripe_refunds, so a payment recorded later is marked refunded too. A refunded
-- hold deposit releases its reservation. Money is never moved here.
create or replace function public.record_charge_refund(p_payment_intent_id text, p_event_id text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_intent   text := nullif(btrim(coalesce(p_payment_intent_id, '')), '');
  v_payment  public.payments;
  v_matched  int := 0;
  v_refunded int := 0;
  v_released int := 0;
begin
  if v_intent is null or char_length(v_intent) > 255 then
    raise exception 'A payment intent id is required' using errcode = '22023';
  end if;
  insert into public.stripe_refunds (payment_intent_id, event_id)
  values (v_intent, left(nullif(btrim(coalesce(p_event_id, '')), ''), 255))
  on conflict (payment_intent_id) do nothing;

  for v_payment in
    select * from public.payments p where p.stripe_payment_intent_id = v_intent order by p.created_at for update
  loop
    v_matched := v_matched + 1;
    if v_payment.status = 'paid' then
      update public.payments p set status = 'refunded' where p.id = v_payment.id;
      v_refunded := v_refunded + 1;
      if v_payment.kind = 'hold_deposit' and v_payment.hold_id is not null then
        update public.listing_holds h
           set status = 'released', released_at = now()
         where h.id = v_payment.hold_id and h.status = 'active';
        if found then
          v_released := v_released + 1;
        end if;
      end if;
    end if;
  end loop;
  return jsonb_build_object('matched', v_matched, 'refunded', v_refunded, 'holds_released', v_released);
end;
$$;

-- Claim a Stripe event: 'process' (go ahead), 'busy' (another delivery holds
-- it, under a 5-minute lease) or 'done' (already processed).
create or replace function public.stripe_event_begin(p_event_id text, p_type text)
returns text language plpgsql security definer set search_path = '' as $$
declare
  v_event public.stripe_events;
begin
  if p_event_id is null or btrim(p_event_id) = '' or char_length(p_event_id) > 255 then
    raise exception 'Invalid event id' using errcode = '22023';
  end if;
  insert into public.stripe_events (id, type, claimed_at, attempts)
  values (p_event_id, left(coalesce(p_type, 'unknown'), 120), now(), 1)
  on conflict (id) do nothing
  returning * into v_event;
  if v_event.id is not null then
    return 'process';
  end if;

  select * into v_event from public.stripe_events e where e.id = p_event_id for update;
  if v_event.processed_at is not null then
    return 'done';
  end if;
  if v_event.claimed_at is not null and v_event.claimed_at > now() - interval '5 minutes' then
    return 'busy';
  end if;
  update public.stripe_events e set claimed_at = now(), attempts = e.attempts + 1 where e.id = p_event_id;
  return 'process';
end;
$$;

create or replace function public.stripe_event_finish(p_event_id text, p_ok boolean, p_error text default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(p_ok, false) then
    update public.stripe_events e set processed_at = now(), last_error = null where e.id = p_event_id;
  else
    update public.stripe_events e set claimed_at = null, last_error = left(p_error, 1000) where e.id = p_event_id;
  end if;
end;
$$;

-- Claim one email so it goes out once. release_notification undoes a claim when the send failed.
create or replace function public.claim_notification(p_target text, p_id uuid)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if p_target = 'payment' then
    update public.payments p set notified_status = p.status
     where p.id = p_id and p.notified_status is distinct from p.status;
  elsif p_target = 'payment_attention' then
    update public.payments p set attention_notified_at = now()
     where p.id = p_id and p.attention_notified_at is null and p.needs_attention is not null;
  elsif p_target = 'auction_winner' then
    update public.auction_results r set winner_notified_at = now()
     where r.id = p_id and r.winner_notified_at is null;
  elsif p_target = 'auction_admin' then
    update public.auction_results r set admin_notified_at = now()
     where r.id = p_id and r.admin_notified_at is null;
  else
    raise exception 'Unknown notification target' using errcode = '22023';
  end if;
  return found;
end;
$$;

create or replace function public.release_notification(p_target text, p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if p_target = 'payment' then
    update public.payments p set notified_status = null where p.id = p_id;
  elsif p_target = 'payment_attention' then
    update public.payments p set attention_notified_at = null where p.id = p_id;
  elsif p_target = 'auction_winner' then
    update public.auction_results r set winner_notified_at = null where r.id = p_id;
  elsif p_target = 'auction_admin' then
    update public.auction_results r set admin_notified_at = null where r.id = p_id;
  else
    raise exception 'Unknown notification target' using errcode = '22023';
  end if;
end;
$$;

-- ----------------------------------------------------------------------------
-- 7. Operations: cron runs, health check, retention, admin counters
-- ----------------------------------------------------------------------------

create or replace function public.cron_try_begin(p_job text, p_lease_minutes int default 10)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  v_id bigint;
begin
  if p_job is null or char_length(p_job) not between 1 and 60 then
    raise exception 'Invalid job name' using errcode = '22023';
  end if;
  if p_lease_minutes is null or p_lease_minutes not between 1 and 120 then
    raise exception 'Invalid lease' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtext(p_job));
  if exists (select 1 from public.cron_runs c
              where c.job = p_job and c.finished_at is null and c.lease_until > now()) then
    return null;
  end if;
  insert into public.cron_runs (job, lease_until)
  values (p_job, now() + make_interval(mins => p_lease_minutes))
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.cron_finish(p_run_id bigint, p_ok boolean, p_details jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  update public.cron_runs
     set finished_at = now(),
         ok          = coalesce(p_ok, false),
         details     = case when jsonb_typeof(p_details) = 'object' then p_details else '{}'::jsonb end
   where id = p_run_id;
$$;

create or replace function public.health_check()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'ok',                   true,
    'schema_version',       public.app_schema_version(),
    'lockdown',             public.app_lockdown_applied(),
    'db_time',              now(),
    'last_cron_success_at', (select max(c.finished_at) from public.cron_runs c
                              where c.job = 'close-auctions' and c.ok));
$$;

-- Retention: rate limits 2 days, processed Stripe events 180 days, cron runs
-- 90 days (the one-off back-fill marker is kept), email log 13 months,
-- audit log 6 years. Payments, results and holds are never pruned.
create or replace function public.prune_operational_data()
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_rate   int;
  v_stripe int;
  v_cron   int;
  v_email  int;
  v_audit  int;
begin
  delete from public.rate_limits where window_start < now() - interval '2 days';
  get diagnostics v_rate = row_count;
  delete from public.stripe_events where processed_at is not null and processed_at < now() - interval '180 days';
  get diagnostics v_stripe = row_count;
  delete from public.cron_runs where started_at < now() - interval '90 days' and job <> 'phase1-backfill';
  get diagnostics v_cron = row_count;
  delete from public.email_log where created_at < now() - interval '395 days';
  get diagnostics v_email = row_count;
  delete from public.audit_log where created_at < now() - interval '2192 days';
  get diagnostics v_audit = row_count;
  return jsonb_build_object('rate_limits', v_rate, 'stripe_events', v_stripe, 'cron_runs', v_cron,
                            'email_log', v_email, 'audit_log', v_audit);
end;
$$;

-- 4.9 Counters for the admin overview.
create or replace function public.admin_overview()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not public.is_admin() then null else jsonb_build_object(
    'listings_pending',           (select count(*) from public.listings where moderation_status = 'pending_review'),
    'listings_approved',          (select count(*) from public.listings where moderation_status = 'approved'),
    'dealers_pending',            (select count(*) from public.dealers where status = 'pending_review'),
    'dealers_approved',           (select count(*) from public.dealers where status = 'approved'),
    'leads_new',                  (select count(*) from public.leads where admin_status = 'new'),
    'leads_total',                (select count(*) from public.leads),
    'buyers_unverified',          (select count(*) from public.profiles where role = 'buyer' and not is_verified_buyer),
    'sponsors_active',            (select count(*) from public.sponsors where is_active),
    'deals_open',                 (select count(*) from public.referral_deals where status in ('pending', 'invoiced')),
    'payments_paid_30d',          (select count(*) from public.payments where status = 'paid' and created_at >= now() - interval '30 days'),
    'auctions_awaiting_payment',  (select count(*) from public.auction_results where status = 'awaiting_payment'),
    'auctions_overdue',           (select count(*) from public.auction_results where status = 'awaiting_payment' and payment_due_at < now()),
    'holds_active',               (select count(*) from public.listing_holds where status = 'active'),
    'payments_needing_attention', (select count(*) from public.payments where needs_attention is not null),
    'emails_failed_7d',           (select count(*) from public.email_log where status = 'failed' and created_at >= now() - interval '7 days')
  ) end;
$$;

-- Money items an admin must act on (the AdminMoneyAttention type).
create or replace function public.admin_money_attention()
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not public.is_admin() then null else jsonb_build_object(
    'payments', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select p.id, p.stripe_session_id, p.kind, l.title as listing_title, p.amount_total, p.currency,
               p.needs_attention, p.created_at
          from public.payments p
          left join public.listings l on l.id = p.listing_id
         where p.needs_attention is not null
         order by p.created_at desc
         limit 100) x),
    'holds', (select coalesce(jsonb_agg(x order by x.created_at desc), '[]'::jsonb) from (
        select h.id, h.listing_id, l.title as listing_title, h.kind, h.buyer_email, h.expires_at,
               h.deposit_paid_at, h.payment_pending_at,
               coalesce(h.payment_pending_at < now() - interval '7 days', false) as bank_transfer_overdue,
               h.created_at
          from public.listing_holds h
          join public.listings l on l.id = h.listing_id
         where h.status = 'active'
         order by h.created_at desc
         limit 100) x),
    'results', (select coalesce(jsonb_agg(x order by x.closed_at desc), '[]'::jsonb) from (
        select r.id, r.listing_title, r.invoice_number, r.winner_email, r.total_usd, r.payment_due_at,
               coalesce(r.payment_due_at < now(), false) as overdue, r.backfilled, r.closed_at
          from public.auction_results r
         where r.status = 'awaiting_payment'
         order by r.closed_at desc
         limit 100) x)
  ) end;
$$;

-- ----------------------------------------------------------------------------
-- 8. Row Level Security for the new tables
-- ----------------------------------------------------------------------------

alter table public.listing_holds   enable row level security;
alter table public.auction_results enable row level security;
alter table public.stripe_events   enable row level security;
alter table public.stripe_refunds  enable row level security;
alter table public.rate_limits     enable row level security;
alter table public.audit_log       enable row level security;
alter table public.email_log       enable row level security;
alter table public.cron_runs       enable row level security;

drop policy if exists auction_results_winner_or_admin_read on public.auction_results;
create policy auction_results_winner_or_admin_read on public.auction_results
  for select to authenticated
  using (winner_id = (select auth.uid()) or public.is_admin());

drop policy if exists listing_holds_admin_read on public.listing_holds;
create policy listing_holds_admin_read on public.listing_holds
  for select to authenticated
  using (public.is_admin());

drop policy if exists audit_log_admin_read on public.audit_log;
create policy audit_log_admin_read on public.audit_log
  for select to authenticated
  using (public.is_admin());

drop policy if exists email_log_admin_read on public.email_log;
create policy email_log_admin_read on public.email_log
  for select to authenticated
  using (public.is_admin());

drop policy if exists cron_runs_admin_read on public.cron_runs;
create policy cron_runs_admin_read on public.cron_runs
  for select to authenticated
  using (public.is_admin());

-- ----------------------------------------------------------------------------
-- 9. Privileges (the complete block, ac000cd grants kept for the old site)
-- ----------------------------------------------------------------------------

revoke all on table public.profiles, public.dealers, public.listings, public.auction_bids,
                    public.leads, public.referral_deals, public.sponsors, public.sponsor_events,
                    public.payments, public.listing_holds, public.auction_results, public.stripe_events, public.stripe_refunds,
                    public.rate_limits, public.audit_log, public.email_log, public.cron_runs
  from anon, authenticated;

grant usage on schema public to anon, authenticated, service_role;

grant all on table public.profiles, public.dealers, public.listings, public.auction_bids,
                   public.leads, public.referral_deals, public.sponsors, public.sponsor_events,
                   public.payments, public.listing_holds, public.auction_results, public.stripe_events, public.stripe_refunds,
                   public.rate_limits, public.email_log, public.cron_runs
  to service_role;
revoke all on table public.audit_log from service_role;
grant select, insert on table public.audit_log to service_role;

revoke all on sequence public.invoice_number_seq from anon, authenticated;
grant usage, select on sequence public.lead_reference_seq, public.invoice_number_seq to service_role;

-- profiles
grant select on table public.profiles to authenticated;
grant update (full_name, role, is_verified_buyer) on table public.profiles to authenticated;

-- dealers (contact details, feed URL, payout account and owner stay private)
grant select (id, company_name, slug, vertical_focus, country, city, logo_url, website_url, rera_orn_number,
              subscription_tier, is_verified, status, is_showcase, created_at)
  on table public.dealers to anon, authenticated;
grant insert, update, delete on table public.dealers to authenticated;

-- listings (price_usd, exact_address, deal_room_docs, reserve_price_usd and admin_notes stay private)
grant select (id, dealer_id, title, slug, vertical, description, public_price_usd, display_currency,
              price_on_request, sale_mode, deposit_amount_usd, country, city, property_status,
              trakheesi_permit_number, images, video_url, specs, is_auction, auction_end_time,
              starting_bid_usd, current_highest_bid_usd, bid_count, has_reserve, reserve_met,
              quality_score, is_featured, moderation_status, is_showcase, deal_room_preview,
              search_tsv, created_at, updated_at, hold_period_days, auction_closed_at)
  on table public.listings to anon, authenticated;
grant insert, update, delete on table public.listings to authenticated;

-- auction_bids (the bidder identity is never exposed; bids cannot be deleted through the API)
grant select (id, listing_id, bidder_paddle, bid_amount_usd, created_at)
  on table public.auction_bids to anon, authenticated;
grant insert (listing_id, bidder_id, bid_amount_usd) on table public.auction_bids to authenticated;

-- leads (the anonymous insert is kept for the old site until the lockdown migration)
grant insert (lead_type, listing_id, buyer_name, buyer_email, buyer_phone, message, metadata)
  on table public.leads to anon, authenticated;
grant select, update, delete on table public.leads to authenticated;

-- referral_deals
grant select, insert, update, delete on table public.referral_deals to authenticated;

-- sponsors (report key, contact and fee stay private)
grant select (id, name, slug, headline, body, cta_label, target_url, image_url, verticals,
              is_active, starts_at, ends_at, created_at)
  on table public.sponsors to anon, authenticated;
grant insert, update, delete on table public.sponsors to authenticated;

-- sponsor_events (the anonymous insert is kept for the old site until the lockdown migration)
grant insert (sponsor_id, event_type, country, vertical, path) on table public.sponsor_events to anon, authenticated;
grant select, delete on table public.sponsor_events to authenticated;

-- payments
grant select on table public.payments to authenticated;

-- new tables: readable through RLS only (winner or admin, admin)
grant select on table public.auction_results, public.listing_holds, public.audit_log,
                      public.email_log, public.cron_runs
  to authenticated;

-- Functions: nothing is callable through the API unless granted below.
revoke execute on all functions in schema public from public, anon, authenticated;

grant execute on function public.price_floor_usd(text)                     to anon, authenticated, service_role;
grant execute on function public.lead_fee_tier_gbp(numeric)                to anon, authenticated, service_role;
grant execute on function public.minimum_next_bid(numeric, numeric, int)   to anon, authenticated, service_role;
grant execute on function public.deal_room_teaser(jsonb)                   to anon, authenticated, service_role;
grant execute on function public.slugify(text)                             to anon, authenticated, service_role;
grant execute on function public.request_role()                            to anon, authenticated, service_role;
grant execute on function public.request_aal()                             to anon, authenticated, service_role;
grant execute on function public.is_admin()                                to anon, authenticated, service_role;
grant execute on function public.is_privileged()                           to anon, authenticated, service_role;
grant execute on function public.owns_dealer(uuid)                         to anon, authenticated, service_role;
grant execute on function public.owns_active_dealer(uuid)                  to anon, authenticated, service_role;
grant execute on function public.create_lead(text, text, text, text, text, uuid, jsonb) to anon, authenticated, service_role;
grant execute on function public.unlock_deal_room(uuid, text, text, text)  to anon, authenticated, service_role;
grant execute on function public.submit_dealer_application(jsonb, jsonb)   to anon, authenticated, service_role;
grant execute on function public.auction_state(uuid)                       to anon, authenticated, service_role;
grant execute on function public.sponsor_report(text, text)                to anon, authenticated, service_role;
grant execute on function public.listing_availability(uuid)                to anon, authenticated, service_role;
grant execute on function public.health_check()                            to anon, authenticated, service_role;
grant execute on function public.app_schema_version()                      to anon, authenticated, service_role;
grant execute on function public.app_lockdown_applied()                    to anon, authenticated, service_role;
grant execute on function public.manage_listings()                         to authenticated, service_role;
grant execute on function public.manage_dealers()                          to authenticated, service_role;
grant execute on function public.admin_sponsors()                          to authenticated, service_role;
grant execute on function public.my_bids()                                 to authenticated, service_role;
grant execute on function public.admin_auction_ledger(uuid)                to authenticated, service_role;
grant execute on function public.admin_overview()                          to authenticated, service_role;
grant execute on function public.admin_money_attention()                   to authenticated, service_role;
grant execute on function public.admin_set_auction_result_status(uuid, text, text) to authenticated, service_role;
grant execute on function public.admin_release_listing_hold(uuid, text)    to authenticated, service_role;
grant execute on function public.my_invoice(text)                          to authenticated, service_role;
grant execute on function public.log_admin_action(text, text, text, jsonb) to authenticated, service_role;
grant execute on function public.close_auction(uuid, numeric, numeric, int)          to service_role;
grant execute on function public.close_due_auctions(numeric, numeric, int, int)      to service_role;
grant execute on function public.pending_auction_notifications(int)                  to service_role;
grant execute on function public.backfill_auction_results(timestamptz)               to service_role;
grant execute on function public.reserve_listing(uuid, text, text, uuid, int)        to service_role;
grant execute on function public.attach_hold_session(uuid, text, timestamptz)        to service_role;
grant execute on function public.release_listing_hold(uuid)                          to service_role;
grant execute on function public.release_expired_holds()                             to service_role;
grant execute on function public.payment_status_allowed(text, text)                  to service_role;
grant execute on function public.apply_checkout_session(text, text, text, jsonb, text, numeric, text) to service_role;
grant execute on function public.record_charge_refund(text, text)                    to service_role;
grant execute on function public.stripe_event_begin(text, text)                      to service_role;
grant execute on function public.stripe_event_finish(text, boolean, text)            to service_role;
grant execute on function public.claim_notification(text, uuid)                      to service_role;
grant execute on function public.release_notification(text, uuid)                    to service_role;
grant execute on function public.rate_limit_hit(text, int, int)                      to service_role;
grant execute on function public.cron_try_begin(text, int)                           to service_role;
grant execute on function public.cron_finish(bigint, boolean, jsonb)                 to service_role;
grant execute on function public.prune_operational_data()                            to service_role;

-- Internal helpers: no API role may call them.
revoke execute on function public.auction_result_json(public.auction_results, boolean) from service_role;
revoke execute on function public.auction_close_args_check(numeric, numeric, int)       from service_role;
revoke execute on function public.auction_close_locked(public.listings, numeric, numeric, int, boolean) from service_role;
revoke execute on function public.audit_row_change()                                    from service_role;
revoke execute on function public.payments_status_guard()                               from service_role;

-- ----------------------------------------------------------------------------
-- 10. Back-fill: close every auction that ended before cut-over (once)
-- ----------------------------------------------------------------------------
do $$
declare
  v_count int;
begin
  if not exists (select 1 from public.cron_runs where job = 'phase1-backfill') then
    v_count := public.backfill_auction_results(now());
    insert into public.cron_runs (job, started_at, finished_at, ok, details)
    values ('phase1-backfill', now(), now(), true, jsonb_build_object('backfilled', v_count));
  end if;
end;
$$;

-- Ask the API layer to pick up the new tables and functions immediately.
notify pgrst, 'reload schema';
