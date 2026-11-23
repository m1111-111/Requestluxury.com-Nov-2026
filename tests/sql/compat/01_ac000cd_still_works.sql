-- ============================================================================
-- Phase 1 one-off compatibility check (not in the regular suite)
-- The original site (ac000cd) keeps working after the additive migration, and
-- again after the lockdown rollback. Run with only the additive migration in
-- supabase/migrations (upgrade mode), and in the normal checkout with a copy of
-- supabase/rollback/20261123000100_phase1_lockdown_rollback.sql named to sort
-- before this file (see docs/PHASE1_SPEC.md section 0.1).
-- Runs in one transaction that ends with ROLLBACK: nothing is kept.
-- A failure raises 'FAIL: ...' and psql (ON_ERROR_STOP) stops.
-- ============================================================================
begin;

-- ---- test helpers (schema rlt, removed by the final rollback) -------------
create schema rlt;
grant usage on schema rlt to anon, authenticated, service_role;
create table rlt.vals (k text primary key, v jsonb);

-- Store and read values across statements and roles.
create function rlt.put(p_k text, p_v jsonb) returns void language sql security definer set search_path = '' as $f$
  insert into rlt.vals (k, v) values (p_k, p_v) on conflict (k) do update set v = excluded.v;
$f$;
create function rlt.get(p_k text) returns jsonb language sql stable security definer set search_path = '' as $f$
  select v from rlt.vals where k = p_k;
$f$;
create function rlt.id(p_k text) returns uuid language sql stable security definer set search_path = '' as $f$
  select (v #>> '{}')::uuid from rlt.vals where k = p_k;
$f$;

-- Identity: set the JWT claims only. Follow with "set local role authenticated" (or anon).
create function rlt.login(p_uid uuid, p_aal text default 'aal2') returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object(
    'sub', p_uid, 'role', 'authenticated', 'aal', p_aal,
    'amr', json_build_array(json_build_object(
      'method', case when p_aal = 'aal2' then 'totp' else 'password' end,
      'timestamp', extract(epoch from now())::bigint)))::text, true);
end;
$f$;
create function rlt.anon() returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
end;
$f$;
create function rlt.service() returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', json_build_object('role', 'service_role')::text, true);
end;
$f$;
create function rlt.logout() returns void language plpgsql as $f$
begin
  perform set_config('request.jwt.claims', '', true);
end;
$f$;

create function rlt.check(p_ok boolean, p_msg text) returns void language plpgsql as $f$
begin
  if p_ok is distinct from true then
    raise exception 'FAIL: %', p_msg;
  end if;
end;
$f$;

-- Run p_sql as the current role and require an error (SQLSTATE and/or message pattern).
create function rlt.expect_error(p_sql text, p_state text, p_like text default null) returns text language plpgsql as $f$
declare
  v_state  text;
  v_msg    text;
  v_detail text;
begin
  begin
    execute p_sql;
  exception when others then
    get stacked diagnostics v_state = returned_sqlstate, v_msg = message_text, v_detail = pg_exception_detail;
    if p_state is not null and v_state <> p_state then
      raise exception 'FAIL: % raised % (%), expected %', p_sql, v_state, v_msg, p_state;
    end if;
    if p_like is not null and v_msg not like p_like then
      raise exception 'FAIL: % raised "%", expected "%"', p_sql, v_msg, p_like;
    end if;
    return coalesce(v_detail, '');
  end;
  raise exception 'FAIL: expected an error from: %', p_sql;
end;
$f$;

-- Fixtures (run as postgres; the caller's claims are kept).
create function rlt.user(p_email text, p_verified boolean default false, p_role text default 'buyer') returns uuid
language plpgsql as $f$
declare
  v_id     uuid := gen_random_uuid();
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data)
  values (v_id, p_email, now(), jsonb_build_object('full_name', 'Test ' || split_part(p_email, '@', 1)));
  update public.profiles set is_verified_buyer = p_verified, role = p_role where id = v_id;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return v_id;
end;
$f$;

create function rlt.dealer(p_owner uuid default null, p_showcase boolean default false) returns uuid
language plpgsql as $f$
declare
  v_id     uuid := gen_random_uuid();
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.dealers (id, owner_id, company_name, slug, vertical_focus, country, city, contact_email, status, is_showcase)
  values (v_id, p_owner, 'Test Dealer ' || left(v_id::text, 8), 'test-dealer-' || v_id, 'horology',
          'United Kingdom', 'London', 'dealer-' || left(v_id::text, 8) || '@example.com', 'approved', p_showcase);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return v_id;
end;
$f$;

create function rlt.listing(
  p_dealer   uuid,
  p_mode     text,
  p_end      timestamptz default null,
  p_reserve  numeric default 0,
  p_showcase boolean default false,
  p_status   text default 'approved',
  p_price    numeric default 20000
) returns uuid
language plpgsql as $f$
declare
  v_id     uuid := gen_random_uuid();
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.listings (id, dealer_id, title, slug, vertical, description, price_usd, sale_mode,
                               deposit_amount_usd, country, city, auction_end_time, starting_bid_usd,
                               reserve_price_usd, moderation_status, is_showcase)
  values (v_id, p_dealer, 'Test lot ' || left(v_id::text, 8), 'test-lot-' || v_id, 'horology',
          'A test listing.', p_price, p_mode,
          case when p_mode = 'hold_deposit' then 500 else 0 end,
          'United Kingdom', 'London',
          case when p_mode = 'timed_auction' then coalesce(p_end, now() + interval '1 hour') end,
          case when p_mode = 'timed_auction' then 1000 else 0 end,
          p_reserve, p_status, p_showcase);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
  return v_id;
end;
$f$;

-- A bid placed by the service role on behalf of a verified buyer.
create function rlt.bid(p_listing uuid, p_bidder uuid, p_amount numeric) returns void
language plpgsql as $f$
declare
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (p_listing, p_bidder, p_amount);
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end;
$f$;

-- End an auction now (as the platform), without closing it.
create function rlt.end_auction(p_listing uuid) returns void
language plpgsql as $f$
declare
  v_claims text := current_setting('request.jwt.claims', true);
begin
  perform set_config('request.jwt.claims', '', true);
  update public.listings set auction_end_time = now() - interval '1 minute' where id = p_listing;
  perform set_config('request.jwt.claims', coalesce(v_claims, ''), true);
end;
$f$;

grant execute on all functions in schema rlt to anon, authenticated, service_role;
-- ---- end of test helpers ---------------------------------------------------

-- The marker says the lockdown is not in force.
select rlt.check(not public.app_lockdown_applied(), 'app_lockdown_applied() is false (additive only, or rolled back)');
select rlt.check(public.app_schema_version() = '20261123000000', 'the additive migration is applied');

do $$
declare
  v_dealer uuid := rlt.dealer();
  v_sponsor uuid;
begin
  perform rlt.put('lot', to_jsonb(rlt.listing(v_dealer, 'inquire_only')));
  perform rlt.put('admin', to_jsonb(rlt.user('admin-compat@example.com', false, 'admin')));
  insert into public.sponsors (name, slug, headline, target_url, is_active)
  values ('Compat sponsor', 'compat-sponsor', 'Headline', '/', true) returning id into v_sponsor;
  perform rlt.put('sponsor', to_jsonb(v_sponsor));
end;
$$;

-- The original site's anonymous paths still work.
select rlt.anon();
set local role anon;
select rlt.put('anon_lead', public.create_lead('asset_inquiry', 'Visitor', 'visitor-compat@example.com', null, 'Hello', rlt.id('lot')));
insert into public.sponsor_events (sponsor_id, event_type, country, vertical, path)
values (rlt.id('sponsor'), 'impression', 'GB', 'horology', '/');
insert into public.leads (lead_type, buyer_name, buyer_email, listing_id)
values ('asset_inquiry', 'Visitor', 'visitor-compat2@example.com', rlt.id('lot'));
-- The listing columns the original code selects (lib/data.ts at ac000cd).
select count(*) >= 0 from (
  select id, dealer_id, title, slug, vertical, description, public_price_usd, display_currency, price_on_request, sale_mode,
         deposit_amount_usd, country, city, property_status, trakheesi_permit_number, images, video_url, specs, is_auction,
         auction_end_time, starting_bid_usd, current_highest_bid_usd, bid_count, has_reserve, reserve_met, quality_score,
         is_featured, moderation_status, is_showcase, deal_room_preview, created_at, updated_at
    from public.listings
   where moderation_status = 'approved'
   limit 5) x;
select rlt.check(public.auction_state(gen_random_uuid()) is null, 'auction_state still callable by anon');
reset role;
select rlt.logout();
select rlt.check(rlt.get('anon_lead') ->> 'reference' ~ '^RL-[0-9]{4}-[0-9]{5}$', 'anon create_lead returns a reference');
select rlt.check(exists (select 1 from public.sponsor_events where sponsor_id = rlt.id('sponsor')), 'anon sponsor event stored');
select rlt.check(exists (select 1 from public.leads where buyer_email = 'visitor-compat2@example.com'), 'anon direct lead stored');

-- An admin signed in with a password only (the original admin) is still an admin.
select rlt.login(rlt.id('admin'), 'aal1');
set local role authenticated;
select rlt.check(public.is_admin(), 'is_admin() is true at aal1 before the lockdown');
select rlt.check(public.admin_overview() is not null, 'admin_overview() works for the original admin');
reset role;
select rlt.logout();

rollback;
