-- ============================================================================
-- Phase 1 database tests: public writes (problem 10 and stays)
-- No direct visitor writes; create_lead approval and fee-tier rules; per-user
-- limits in the database; the stays rules cannot be bypassed.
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

-- Fixtures -------------------------------------------------------------------
do $$
declare
  v_dealer  uuid := rlt.dealer();
  v_sponsor uuid;
begin
  perform rlt.put('member', to_jsonb(rlt.user('member-40@example.com')));
  perform rlt.put('approved', to_jsonb(rlt.listing(v_dealer, 'inquire_only', p_price => 2500000)));
  perform rlt.put('pending', to_jsonb(rlt.listing(v_dealer, 'inquire_only', p_status => 'pending_review')));
  perform rlt.put('rejected', to_jsonb(rlt.listing(v_dealer, 'inquire_only', p_status => 'rejected')));
  perform rlt.put('archived', to_jsonb(rlt.listing(v_dealer, 'inquire_only', p_status => 'archived')));
  insert into public.sponsors (name, slug, headline, target_url, is_active)
  values ('Test sponsor 40', 'test-sponsor-40', 'Test headline', '/concierge', true)
  returning id into v_sponsor;
  perform rlt.put('sponsor', to_jsonb(v_sponsor));
end;
$$;

-- As a visitor with the public key: no direct writes, no RPCs that write.
select rlt.anon();
set local role anon;
select rlt.expect_error(format('insert into public.leads (lead_type, buyer_name, buyer_email) values (%L, %L, %L)',
                               'asset_inquiry', 'Visitor', 'visitor-40@example.com'), '42501');
select rlt.expect_error(format('insert into public.sponsor_events (sponsor_id, event_type) values (%L, %L)',
                               rlt.id('sponsor'), 'impression'), '42501');
select rlt.expect_error(format('select public.create_lead(%L, %L, %L)', 'asset_inquiry', 'Visitor', 'visitor-40@example.com'), '42501');
select rlt.expect_error(format('select public.unlock_deal_room(%L, %L, %L)', rlt.id('approved'), 'Visitor', 'visitor-40@example.com'), '42501');
select rlt.expect_error(format('select public.submit_dealer_application(%L::jsonb)', '{"company_name":"Visitor Ltd"}'), '42501');
select rlt.expect_error(format('select public.rate_limit_hit(%L, 5, 60)', 'anon-test'), '42501');
reset role;

-- A signed-in member cannot insert directly either.
select rlt.login(rlt.id('member'));
set local role authenticated;
select rlt.expect_error(format('insert into public.leads (lead_type, buyer_name, buyer_email) values (%L, %L, %L)',
                               'asset_inquiry', 'Member', 'member-40@example.com'), '42501');
select rlt.expect_error(format('insert into public.sponsor_events (sponsor_id, event_type) values (%L, %L)',
                               rlt.id('sponsor'), 'click'), '42501');
select rlt.expect_error(format('select public.rate_limit_hit(%L, 5, 60)', 'member-test'), '42501');
reset role;

-- The service role (the site's server routes) can register leads on approved listings only.
select rlt.service();
set local role service_role;
select rlt.put('svc_lead', public.create_lead('asset_inquiry', 'Visitor', 'visitor-40@example.com', null, 'Hello', rlt.id('approved')));
select rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, %L)', 'asset_inquiry', 'Visitor', 'v@example.com', rlt.id('pending')),
                        '22023', 'This listing is not available');
select rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, %L)', 'asset_inquiry', 'Visitor', 'v@example.com', rlt.id('rejected')),
                        '22023', 'This listing is not available');
select rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, %L)', 'asset_inquiry', 'Visitor', 'v@example.com', rlt.id('archived')),
                        '22023', 'This listing is not available');
select rlt.expect_error(format('select public.unlock_deal_room(%L, %L, %L)', rlt.id('pending'), 'Visitor', 'v@example.com'),
                        '22023', 'This listing is not available');
reset role;
select rlt.logout();
select rlt.check(rlt.get('svc_lead') ->> 'reference' ~ '^RL-[0-9]{4}-[0-9]{5}$', 'service create_lead returns a reference');
select rlt.check((rlt.get('svc_lead') ->> 'lead_fee_tier_gbp')::numeric = 75, 'the platform sees the fee tier');

-- A signed-in member: fee tier hidden, 30 leads an hour, stays rules enforced by the trigger.
select rlt.login(rlt.id('member'));
set local role authenticated;
select rlt.put('member_lead', public.create_lead('asset_inquiry', 'Member', 'member-40@example.com', null, null, rlt.id('approved')));
select rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Member', 'member-40@example.com',
                               '{"stay_type":"chalet","destination":"Verbier","arrival":"2027-01-10","departure":"2027-01-17","adults":4,"ski_pass":true}'),
                        '22023', 'A stay enquiry covers one property and one stay only');
select rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, %L, %L::jsonb)', 'stay_enquiry', 'Member', 'member-40@example.com',
                               rlt.id('approved'), '{"stay_type":"chalet","destination":"Verbier"}'),
                        '22023', 'A stay enquiry covers one property and one stay only');
do $$
declare
  i int;
begin
  -- 1 lead so far this hour; 29 more are allowed, the 31st is refused.
  for i in 1..29 loop
    perform public.create_lead('bespoke_sourcing', 'Member', 'member-40@example.com', null, 'Request ' || i);
  end loop;
end;
$$;
select rlt.expect_error(format('select public.create_lead(%L, %L, %L)', 'bespoke_sourcing', 'Member', 'member-40@example.com'),
                        'PT429', 'Too many requests. Please wait a moment and try again.');
reset role;
select rlt.logout();
select rlt.check((rlt.get('member_lead') ->> 'lead_fee_tier_gbp')::numeric = 0, 'a member never sees the fee tier');
select rlt.check((select lead_fee_tier_gbp from public.leads where id = (rlt.get('member_lead') ->> 'id')::uuid) = 75,
                 'the fee tier is still stored for the platform');
select rlt.check((select count(*) from public.leads where buyer_email = 'member-40@example.com') = 30, '30 member leads stored');

-- Dealer applications: 3 a day for a signed-in member.
select rlt.login(rlt.id('member'));
set local role authenticated;
do $$
declare
  i int;
begin
  for i in 1..3 loop
    perform public.submit_dealer_application(jsonb_build_object(
      'company_name', 'Member Dealer ' || i, 'country', 'United Kingdom', 'city', 'London',
      'contact_email', 'member-40@example.com'));
  end loop;
end;
$$;
select rlt.expect_error(format('select public.submit_dealer_application(%L::jsonb)',
                               '{"company_name":"Member Dealer 4","country":"United Kingdom","city":"London","contact_email":"member-40@example.com"}'),
                        'PT429');
reset role;
select rlt.logout();

-- rate_limit_hit: a fixed window.
select rlt.check(public.rate_limit_hit('t', 2, 60), 'rate limit 1 of 2');
select rlt.check(public.rate_limit_hit('t', 2, 60), 'rate limit 2 of 2');
select rlt.check(not public.rate_limit_hit('t', 2, 60), 'rate limit exceeded');
update public.rate_limits set window_start = now() - interval '61 seconds' where bucket = 't';
select rlt.check(public.rate_limit_hit('t', 2, 60), 'a new window starts after 60 seconds');
select rlt.expect_error(format('select public.rate_limit_hit(%L, 0, 60)', 'u'), '22023');
select rlt.expect_error(format('select public.rate_limit_hit(%L, 1, 90000)', 'u'), '22023');
select rlt.expect_error(format('select public.rate_limit_hit(%L, 1, 60)', repeat('x', 201)), '22023');

rollback;
