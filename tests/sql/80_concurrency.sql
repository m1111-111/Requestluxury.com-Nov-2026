-- ============================================================================
-- Phase 1 database tests: concurrency (problems 1 and 2)
-- Two sessions at once, through dblink: reserving one item, a bid racing the
-- close of its lot, and two paid settlements of one item.
-- dblink sessions cannot see uncommitted data, so this file COMMITS its
-- fixtures (every id, slug and email starts with cc-test-) and deletes them
-- at the end, also after a failed scenario. Needs the dblink extension.
-- A failure raises 'FAIL: ...' after the clean-up.
-- ============================================================================

create extension if not exists dblink;

drop schema if exists rltc cascade;
create schema rltc;
create table rltc.failures (scenario text, msg text);
create table rltc.started (at timestamptz);
insert into rltc.started values (clock_timestamp());

-- The local stack accepts dblink logins with a password over the network only.
create function rltc.connstr() returns text language plpgsql as $f$
declare
  v_host text;
  v_str  text;
begin
  foreach v_host in array array['db', '127.0.0.1', 'localhost'] loop
    v_str := format('host=%s port=5432 dbname=postgres user=postgres password=postgres', v_host);
    begin
      perform dblink_connect('cc_probe', v_str);
      perform dblink_disconnect('cc_probe');
      return v_str;
    exception when others then
      null;
    end;
  end loop;
  raise exception 'FAIL: dblink cannot connect back to this database';
end;
$f$;

create function rltc.cleanup() returns void language plpgsql as $f$
begin
  delete from public.payments where stripe_session_id like 'cc-test-%';
  delete from public.auction_results where listing_id in (select id from public.listings where slug like 'cc-test-%');
  delete from public.listings where slug like 'cc-test-%';
  delete from public.dealers where slug like 'cc-test-%';
  delete from public.rate_limits where bucket in (select 'db:bid:' || id::text from auth.users where email like 'cc-test-%');
  delete from auth.users where email like 'cc-test-%';
  delete from public.audit_log where created_at >= (select at from rltc.started);
end;
$f$;

-- Record a failure and drop both sessions (which rolls back anything they left open).
create function rltc.fail(p_scenario text, p_msg text) returns void language plpgsql as $f$
begin
  insert into rltc.failures values (p_scenario, p_msg);
  perform rltc.reconnect();
end;
$f$;

create function rltc.reconnect() returns void language plpgsql as $f$
declare
  v_name text;
begin
  foreach v_name in array array['cc_a', 'cc_b'] loop
    begin
      perform dblink_disconnect(v_name);
    exception when others then
      null;
    end;
    perform dblink_connect(v_name, rltc.connstr());
  end loop;
end;
$f$;

-- Connect two sessions.
select rltc.reconnect();

-- Fixtures (committed) -------------------------------------------------------
select rltc.cleanup();
insert into auth.users (id, email, email_confirmed_at) values
  ('cc000000-0000-4000-8000-000000000001', 'cc-test-x@example.com', now()),
  ('cc000000-0000-4000-8000-000000000002', 'cc-test-y@example.com', now());
update public.profiles set is_verified_buyer = true where email like 'cc-test-%';
insert into public.dealers (id, company_name, slug, vertical_focus, country, city, contact_email, status)
values ('cc000000-0000-4000-8000-0000000000d1', 'CC Test Dealer', 'cc-test-dealer', 'horology',
        'United Kingdom', 'London', 'cc-test-dealer@example.com', 'approved');
insert into public.listings (id, dealer_id, title, slug, vertical, description, price_usd, sale_mode, country, city,
                             auction_end_time, starting_bid_usd, moderation_status)
values
  ('cc000000-0000-4000-8000-0000000000a1', 'cc000000-0000-4000-8000-0000000000d1', 'cc-test reserve race', 'cc-test-reserve',
   'horology', 'Concurrency test.', 20000, 'direct_buy', 'United Kingdom', 'London', null, 0, 'approved'),
  ('cc000000-0000-4000-8000-0000000000a2', 'cc000000-0000-4000-8000-0000000000d1', 'cc-test close first', 'cc-test-close-first',
   'horology', 'Concurrency test.', 20000, 'timed_auction', 'United Kingdom', 'London', now() + interval '1 hour', 1000, 'approved'),
  ('cc000000-0000-4000-8000-0000000000a3', 'cc000000-0000-4000-8000-0000000000d1', 'cc-test bid first', 'cc-test-bid-first',
   'horology', 'Concurrency test.', 20000, 'timed_auction', 'United Kingdom', 'London', now() + interval '1 hour', 1000, 'approved'),
  ('cc000000-0000-4000-8000-0000000000a4', 'cc000000-0000-4000-8000-0000000000d1', 'cc-test settle race', 'cc-test-settle',
   'horology', 'Concurrency test.', 20000, 'direct_buy', 'United Kingdom', 'London', null, 0, 'approved');
insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd)
values ('cc000000-0000-4000-8000-0000000000a2', 'cc000000-0000-4000-8000-000000000001', 2000);
update public.listings set auction_end_time = now() - interval '1 minute' where id = 'cc000000-0000-4000-8000-0000000000a2';

-- Scenario 1: two buyers reserve the same item at once -> one hold, one PT409.
do $$
declare
  v_res text;
  v_err text;
begin
  perform dblink_exec('cc_a', 'begin');
  perform * from dblink('cc_a', $q$select public.reserve_listing('cc000000-0000-4000-8000-0000000000a1', 'direct_buy', 'cc-test-a@example.com')::text$q$) as t(r text);
  perform dblink_send_query('cc_b', $q$select public.reserve_listing('cc000000-0000-4000-8000-0000000000a1', 'direct_buy', 'cc-test-b@example.com')::text$q$);
  perform pg_sleep(0.5);
  if dblink_is_busy('cc_b') <> 1 then
    perform rltc.fail('reserve', 'the second reservation did not wait for the first');
  end if;
  perform dblink_exec('cc_a', 'commit');
  select r into v_res from dblink_get_result('cc_b', false) as t(r text);
  v_err := dblink_error_message('cc_b');
  perform * from dblink_get_result('cc_b', false) as t(r text);
  if v_res is not null or v_err not like '%reserved by another buyer%' then
    perform rltc.fail('reserve', format('second buyer got %s / %s', v_res, v_err));
  end if;
  if (select count(*) from public.listing_holds where listing_id = 'cc000000-0000-4000-8000-0000000000a1') <> 1 then
    perform rltc.fail('reserve', 'expected exactly one hold');
  end if;
exception when others then
  perform rltc.fail('reserve', sqlerrm);
end;
$$;

-- Scenario 2a: the close holds the lot -> a racing bid is refused and is not in the hammer.
do $$
declare
  v_res text;
  v_err text;
begin
  perform dblink_exec('cc_a', 'begin');
  perform * from dblink('cc_a', $q$select public.close_auction('cc000000-0000-4000-8000-0000000000a2', 0.06, 0, 7)::text$q$) as t(r text);
  perform dblink_send_query('cc_b', $q$insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd)
    values ('cc000000-0000-4000-8000-0000000000a2', 'cc000000-0000-4000-8000-000000000002', 5000) returning id::text$q$);
  perform pg_sleep(0.5);
  if dblink_is_busy('cc_b') <> 1 then
    perform rltc.fail('close-first', 'the bid did not wait for the close');
  end if;
  perform dblink_exec('cc_a', 'commit');
  select r into v_res from dblink_get_result('cc_b', false) as t(r text);
  v_err := dblink_error_message('cc_b');
  perform * from dblink_get_result('cc_b', false) as t(r text);
  if v_res is not null or v_err not like '%This auction has closed%' then
    perform rltc.fail('close-first', format('racing bid got %s / %s', v_res, v_err));
  end if;
  if (select hammer_price_usd from public.auction_results where listing_id = 'cc000000-0000-4000-8000-0000000000a2') <> 2000 then
    perform rltc.fail('close-first', 'hammer is not the last accepted bid');
  end if;
  if exists (select 1 from public.auction_bids where listing_id = 'cc000000-0000-4000-8000-0000000000a2' and bid_amount_usd = 5000) then
    perform rltc.fail('close-first', 'the refused bid was stored');
  end if;
exception when others then
  perform rltc.fail('close-first', sqlerrm);
end;
$$;

-- Scenario 2b: a bid holds the lot as it ends -> the close waits, sees the
-- extended end time and does not close; the bid is in the hammer later.
update public.listings set auction_end_time = clock_timestamp() + interval '2 seconds' where id = 'cc000000-0000-4000-8000-0000000000a3';
do $$
declare
  v_res text;
  v_err text;
begin
  perform dblink_exec('cc_a', 'begin');
  perform * from dblink('cc_a', $q$insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd)
    values ('cc000000-0000-4000-8000-0000000000a3', 'cc000000-0000-4000-8000-000000000001', 3000) returning id::text$q$) as t(r text);
  perform pg_sleep(2.5);  -- the original end time has now passed
  perform dblink_send_query('cc_b', $q$select coalesce(public.close_auction('cc000000-0000-4000-8000-0000000000a3', 0.06, 0, 7)::text, 'not closed')$q$);
  perform pg_sleep(0.5);
  if dblink_is_busy('cc_b') <> 1 then
    perform rltc.fail('bid-first', 'the close did not wait for the bid');
  end if;
  perform dblink_exec('cc_a', 'commit');
  select r into v_res from dblink_get_result('cc_b', false) as t(r text);
  v_err := dblink_error_message('cc_b');
  perform * from dblink_get_result('cc_b', false) as t(r text);
  if v_res is distinct from 'not closed' then
    perform rltc.fail('bid-first', format('close returned %s / %s', v_res, v_err));
  end if;
  if (select auction_closed_at from public.listings where id = 'cc000000-0000-4000-8000-0000000000a3') is not null then
    perform rltc.fail('bid-first', 'the lot was closed although the bid extended it');
  end if;
exception when others then
  perform rltc.fail('bid-first', sqlerrm);
end;
$$;
update public.listings set auction_end_time = now() - interval '1 second' where id = 'cc000000-0000-4000-8000-0000000000a3';
do $$
begin
  if (public.close_auction('cc000000-0000-4000-8000-0000000000a3', 0.06, 0, 7) ->> 'hammer_price_usd')::numeric <> 3000 then
    perform rltc.fail('bid-first', 'the accepted bid is not the hammer');
  end if;
exception when others then
  perform rltc.fail('bid-first', sqlerrm);
end;
$$;

-- Scenario 3: two paid sessions for one item at once -> one converted hold, one conflict.
do $$
declare
  v_hold jsonb := public.reserve_listing('cc000000-0000-4000-8000-0000000000a4', 'direct_buy', 'cc-test-s1@example.com');
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cc-test-s1', now() + interval '35 minutes');
exception when others then
  perform rltc.fail('settle', 'setup: ' || sqlerrm);
end;
$$;
do $$
declare
  v_res text;
  v_err text;
begin
  perform dblink_exec('cc_a', 'begin');
  perform * from dblink('cc_a', $q$select public.apply_checkout_session('cc-test-s1', null, 'paid',
    '{"kind":"direct_buy","listing_id":"cc000000-0000-4000-8000-0000000000a4"}'::jsonb, 'cc-test-s1@example.com', 20700, 'usd')::text$q$) as t(r text);
  perform dblink_send_query('cc_b', $q$select public.apply_checkout_session('cc-test-s2', null, 'paid',
    '{"kind":"direct_buy","listing_id":"cc000000-0000-4000-8000-0000000000a4"}'::jsonb, 'cc-test-s2@example.com', 20700, 'usd')::text$q$);
  perform pg_sleep(0.5);
  if dblink_is_busy('cc_b') <> 1 then
    perform rltc.fail('settle', 'the second settlement did not wait for the first');
  end if;
  perform dblink_exec('cc_a', 'commit');
  select r into v_res from dblink_get_result('cc_b', false) as t(r text);
  v_err := dblink_error_message('cc_b');
  perform * from dblink_get_result('cc_b', false) as t(r text);
  if v_res is null or not (v_res::jsonb -> 'hold' ->> 'conflict')::boolean then
    perform rltc.fail('settle', format('second settlement got %s / %s', v_res, v_err));
  end if;
  if (select count(*) from public.listing_holds where listing_id = 'cc000000-0000-4000-8000-0000000000a4' and status = 'converted') <> 1 then
    perform rltc.fail('settle', 'expected exactly one converted hold');
  end if;
  if (select needs_attention from public.payments where stripe_session_id = 'cc-test-s2') is distinct from 'double_sale_refund_required' then
    perform rltc.fail('settle', 'the second payment is not flagged for a refund');
  end if;
exception when others then
  perform rltc.fail('settle', sqlerrm);
end;
$$;

-- Clean up, then report.
select rltc.reconnect();
select dblink_disconnect('cc_a');
select dblink_disconnect('cc_b');
select rltc.cleanup();
do $$
declare
  v_msg text;
begin
  select string_agg(scenario || ': ' || msg, '; ') into v_msg from rltc.failures;
  drop schema rltc cascade;
  if v_msg is not null then
    raise exception 'FAIL: %', v_msg;
  end if;
end;
$$;
