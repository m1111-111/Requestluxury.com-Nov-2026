-- ============================================================================
-- Phase 1 database tests: operations (problem 16 and stays)
-- health_check, email_log and cron_runs access, the cron lease, retention,
-- and the stays enquiry rules.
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
begin
  perform rlt.put('admin', to_jsonb(rlt.user('admin-60@example.com', false, 'admin')));
  perform rlt.put('member', to_jsonb(rlt.user('member-60@example.com')));
  perform rlt.put('lot', to_jsonb(rlt.listing(rlt.dealer(), 'inquire_only')));
  insert into public.email_log (template, to_email, subject, status) values ('lead_notification', 'ops-60@example.com', 'Test', 'sent');
end;
$$;

-- health_check() is public and reports the final schema state.
select rlt.anon();
set local role anon;
select rlt.put('health', public.health_check());
select rlt.check(public.app_schema_version() = '20261123000000' and public.app_lockdown_applied(), 'version markers callable by anon');
-- Visitors cannot read or write the operational tables.
select rlt.expect_error('select count(*) from public.email_log', '42501');
select rlt.expect_error('select count(*) from public.cron_runs', '42501');
select rlt.expect_error('insert into public.email_log (template, to_email, subject, status) values (''x'', ''a@b.co'', ''s'', ''sent'')', '42501');
select rlt.expect_error('insert into public.cron_runs (job) values (''x'')', '42501');
reset role;
select rlt.logout();
select rlt.check((rlt.get('health') ->> 'ok')::boolean and rlt.get('health') ->> 'schema_version' = '20261123000000'
                 and (rlt.get('health') ->> 'lockdown')::boolean and rlt.get('health') ? 'db_time'
                 and rlt.get('health') ? 'last_cron_success_at', 'health_check body: ' || rlt.get('health')::text);

-- A member sees no rows and cannot write; an admin with MFA can read email_log.
select rlt.login(rlt.id('member'));
set local role authenticated;
select rlt.check((select count(*) from public.email_log) = 0, 'a member reads no email_log rows');
select rlt.check((select count(*) from public.cron_runs) = 0, 'a member reads no cron_runs rows');
select rlt.expect_error('insert into public.email_log (template, to_email, subject, status) values (''x'', ''a@b.co'', ''s'', ''sent'')', '42501');
select rlt.expect_error('insert into public.cron_runs (job) values (''x'')', '42501');
reset role;
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select rlt.check((select count(*) from public.email_log where to_email = 'ops-60@example.com') = 1, 'an admin reads email_log');
reset role;
select rlt.login(rlt.id('admin'), 'aal1');
set local role authenticated;
select rlt.check((select count(*) from public.email_log) = 0, 'an admin without MFA reads nothing');
reset role;
select rlt.logout();

-- Cron runs never overlap; a finished run frees the job.
do $$
declare
  v_first  bigint := public.cron_try_begin('t', 10);
  v_second bigint := public.cron_try_begin('t', 10);
  v_third  bigint;
begin
  perform rlt.check(v_first is not null, 'cron_try_begin returns a run id');
  perform rlt.check(v_second is null, 'a second run of the same job is refused');
  perform rlt.check(public.cron_try_begin('other-job', 10) is not null, 'another job can run');
  perform public.cron_finish(v_first, true, '{"closed": 0}'::jsonb);
  v_third := public.cron_try_begin('t', 10);
  perform rlt.check(v_third is not null and v_third <> v_first, 'a new run after cron_finish');
  update public.cron_runs set lease_until = now() - interval '1 minute' where id = v_third;
  perform rlt.check(public.cron_try_begin('t', 10) is not null, 'an expired lease frees the job');
  perform rlt.check((select ok and finished_at is not null and details ->> 'closed' = '0' from public.cron_runs where id = v_first),
                    'cron_finish records the outcome');
  -- health_check reports the last successful close-auctions run only.
  perform rlt.check((public.health_check() ->> 'last_cron_success_at') is null, 'no close-auctions run yet');
  perform public.cron_finish(public.cron_try_begin('close-auctions', 10), true);
  perform rlt.check((public.health_check() ->> 'last_cron_success_at')::timestamptz = now(), 'last successful close-auctions run');
end;
$$;

-- Retention.
do $$
declare
  v jsonb;
begin
  insert into public.rate_limits (bucket, window_start, hits) values ('old-60', now() - interval '3 days', 1), ('new-60', now(), 1);
  insert into public.email_log (created_at, template, to_email, subject, status)
  values (now() - interval '400 days', 'other', 'old-60@example.com', 'Old', 'sent'),
         (now() - interval '300 days', 'other', 'recent-60@example.com', 'Recent', 'sent');
  insert into public.audit_log (created_at, actor_role, action) values (now() - interval '2200 days', 'system', 'test.old'),
                                                                      (now() - interval '2000 days', 'system', 'test.recent');
  insert into public.stripe_events (id, type, processed_at) values ('evt_old_60', 't', now() - interval '200 days'),
                                                                  ('evt_new_60', 't', now() - interval '10 days');
  insert into public.cron_runs (job, started_at, finished_at, ok) values ('old-job', now() - interval '100 days', now() - interval '100 days', true);
  update public.cron_runs set started_at = now() - interval '1000 days' where job = 'phase1-backfill';
  v := public.prune_operational_data();
  perform rlt.check(v ?& array['rate_limits', 'stripe_events', 'cron_runs', 'email_log', 'audit_log'], 'prune returns the counts: ' || v::text);
  perform rlt.check(not exists (select 1 from public.rate_limits where bucket = 'old-60')
                    and exists (select 1 from public.rate_limits where bucket = 'new-60'), 'rate_limits older than 2 days pruned');
  perform rlt.check(not exists (select 1 from public.email_log where to_email = 'old-60@example.com')
                    and exists (select 1 from public.email_log where to_email = 'recent-60@example.com'), 'email_log kept 13 months');
  perform rlt.check(not exists (select 1 from public.audit_log where action = 'test.old')
                    and exists (select 1 from public.audit_log where action = 'test.recent'), 'audit_log kept 6 years');
  perform rlt.check(not exists (select 1 from public.stripe_events where id = 'evt_old_60')
                    and exists (select 1 from public.stripe_events where id = 'evt_new_60'), 'processed stripe_events kept 180 days');
  perform rlt.check(not exists (select 1 from public.cron_runs where job = 'old-job')
                    and exists (select 1 from public.cron_runs where job = 'phase1-backfill'), 'cron_runs kept 90 days, the back-fill marker always');
end;
$$;

-- Stays: one subject per enquiry, enforced for every caller.
do $$
declare
  v_ok jsonb := '{"stay_type":"chalet","destination":"Verbier","arrival":"2027-01-10","departure":"2027-01-17","adults":4,"children":2,"budget_gbp_per_week":15000,"flexible_dates":false,"source":"stays"}'::jsonb;
  v_lead public.leads;
begin
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  (v_ok || '{"car_hire":true}'::jsonb)::text), '22023', 'A stay enquiry covers one property and one stay only');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, %L, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  rlt.id('lot'), v_ok::text), '22023', 'A stay enquiry covers one property and one stay only');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{stay_type}', '"yacht"')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{destination}', '"X"')::text), '22023');
  perform rlt.expect_error(format('insert into public.leads (lead_type, buyer_name, buyer_email, metadata) values (%L, %L, %L, %L::jsonb)',
                                  'stay_enquiry', 'Guest', 'guest-60@example.com', (v_ok || '{"flight":"LHR-GVA"}'::jsonb)::text), '22023');
  -- Single values only, one date range, one party (the same rules as parseStayEnquiry).
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{source}', '{"flight":"LHR-GVA","car_hire":"SUV","ski_pass":true,"price_gbp":25000}')::text),
                           '22023', 'A stay enquiry covers one property and one stay only');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{destination}', '["Verbier","Zermatt"]')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{arrival}', '["2027-01-09","2027-02-06"]')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  (v_ok - 'source')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{adults}', '0')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{adults}', '2.5')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  (v_ok - 'adults')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{children}', '31')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{departure}', '"2027-01-10"')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{departure}', '"2027-03-12"')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{arrival}', '"next week"')::text), '22023');
  perform rlt.expect_error(format('select public.create_lead(%L, %L, %L, null, null, null, %L::jsonb)', 'stay_enquiry', 'Guest', 'guest-60@example.com',
                                  jsonb_set(v_ok, '{arrival}', '"2027-13-40"')::text), '22023');
  -- A valid enquiry is accepted with no lead fee, even with a budget.
  perform public.create_lead('stay_enquiry', 'Guest', 'guest-60@example.com', null, 'Ski week', null, v_ok);
  select * into v_lead from public.leads where buyer_email = 'guest-60@example.com' and lead_type = 'stay_enquiry';
  perform rlt.check(v_lead.id is not null and v_lead.lead_fee_tier_gbp = 0 and v_lead.listing_id is null, 'valid stay enquiry accepted, fee 0');
end;
$$;
select rlt.login(rlt.id('member'));
set local role authenticated;
select rlt.put('member_stay', public.create_lead('stay_enquiry', 'Member', 'member-60@example.com', null, null, null,
  '{"stay_type":"villa","destination":"Mallorca","arrival":"2027-06-01","departure":"2027-06-08","adults":2,"source":"stays"}'::jsonb));
reset role;
select rlt.logout();
select rlt.check((rlt.get('member_stay') ->> 'lead_fee_tier_gbp')::numeric = 0 and rlt.get('member_stay') ? 'reference',
                 'a member stay enquiry through create_lead');

rollback;
