-- ============================================================================
-- Phase 1 database tests: auctions (problems 1, 5 and 6)
-- Close decision, frozen totals, invoice numbers, my_bids statuses, showcase
-- lots, winner-only amounts, notifications, off-line settlement, back-fill.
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

-- (m, part 1) Back-fill at cut-over: no auction that ended before the
-- migration (or the first schema.sql run) is left open, and the marker exists.
do $$
declare
  v_marker timestamptz;
begin
  select started_at into v_marker from public.cron_runs where job = 'phase1-backfill';
  perform rlt.check(v_marker is not null, 'phase1-backfill marker row exists');
  perform rlt.check(not exists (
    select 1 from public.listings l
     where l.is_auction and l.auction_end_time <= v_marker and l.auction_closed_at is null),
    'every auction that ended before cut-over was closed by the back-fill');
  perform rlt.check(not exists (
    select 1 from public.auction_results r
     where r.backfilled and (r.winner_notified_at is null or r.admin_notified_at is null)),
    'back-filled results are marked as notified (no email is sent for them)');
end;
$$;

-- Fixtures -------------------------------------------------------------------
do $$
declare
  v_dealer uuid := rlt.dealer();
begin
  perform rlt.put('dealer', to_jsonb(v_dealer));
  perform rlt.put('alice', to_jsonb(rlt.user('alice-10@example.com', true)));
  perform rlt.put('bob',   to_jsonb(rlt.user('bob-10@example.com', true)));
  perform rlt.put('carol', to_jsonb(rlt.user('carol-10@example.com', false)));
  perform rlt.put('admin', to_jsonb(rlt.user('admin-10@example.com', false, 'admin')));

  perform rlt.put('sold',     to_jsonb(rlt.listing(v_dealer, 'timed_auction', p_reserve => 10000)));
  perform rlt.put('rnm',      to_jsonb(rlt.listing(v_dealer, 'timed_auction', p_reserve => 50000)));
  perform rlt.put('nobids',   to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('showcase', to_jsonb(rlt.listing(v_dealer, 'timed_auction', p_showcase => true)));
  perform rlt.put('twin',     to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('archived', to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('future',   to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('due',      to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('moved',    to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('live',     to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('pending',  to_jsonb(rlt.listing(v_dealer, 'timed_auction', p_reserve => 2000)));
end;
$$;

-- Problem 6: a showcase lot refuses bids; an otherwise identical lot accepts them.
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.expect_error(format('insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (%L, %L, 5000)',
                               rlt.id('showcase'), rlt.id('alice')),
                        '22023', 'Showcase lots are illustrative and do not accept bids');
insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (rlt.id('twin'), rlt.id('alice'), 5000);
reset role;
select rlt.logout();
select rlt.check((select bid_count from public.listings where id = rlt.id('twin')) = 1, 'non-showcase twin lot took the bid');

-- Bids for the lots under test.
select rlt.bid(rlt.id('sold'), rlt.id('alice'), 11000);
select rlt.bid(rlt.id('sold'), rlt.id('bob'), 12345.67);
select rlt.bid(rlt.id('rnm'), rlt.id('alice'), 20000);
select rlt.bid(rlt.id('archived'), rlt.id('alice'), 3000);
select rlt.bid(rlt.id('live'), rlt.id('alice'), 1000);
select rlt.bid(rlt.id('live'), rlt.id('bob'), 1500);
select rlt.bid(rlt.id('pending'), rlt.id('alice'), 2500);

-- Problem 5, before the end: leading and outbid.
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.put('alice_bids_live', public.my_bids());
reset role;
select rlt.logout();
do $$
declare
  v jsonb := (select b from jsonb_array_elements(rlt.get('alice_bids_live')) b where b ->> 'listing_id' = rlt.id('live')::text);
  w jsonb := (select b from jsonb_array_elements(rlt.get('alice_bids_live')) b where b ->> 'listing_id' = rlt.id('sold')::text);
begin
  perform rlt.check(v ->> 'status' = 'outbid', 'my_bids: outbid before the end (' || coalesce(v ->> 'status', 'null') || ')');
  perform rlt.check(not (v ->> 'ended')::boolean and not (v ->> 'closed')::boolean, 'my_bids: live lot not ended or closed');
  perform rlt.check(w ->> 'status' = 'outbid', 'my_bids: alice outbid on the sold lot before the end');
end;
$$;
select rlt.login(rlt.id('bob'));
set local role authenticated;
select rlt.check((select b ->> 'status' from jsonb_array_elements(public.my_bids()) b
                   where b ->> 'listing_id' = rlt.id('live')::text) = 'leading', 'my_bids: leading before the end');
reset role;
select rlt.logout();

-- Ended but not yet closed: the status close would give, no invoice yet.
select rlt.end_auction(rlt.id('pending'));
select rlt.login(rlt.id('alice'));
set local role authenticated;
do $$
declare
  v jsonb := (select b from jsonb_array_elements(public.my_bids()) b where b ->> 'listing_id' = rlt.id('pending')::text);
begin
  perform rlt.check(v ->> 'status' = 'won' and v -> 'invoice_number' = 'null'::jsonb
                    and (v ->> 'ended')::boolean and not (v ->> 'closed')::boolean,
                    'my_bids: ended but not closed shows won with no invoice (' || v::text || ')');
end;
$$;
reset role;
select rlt.logout();

-- (a) Sold: hammer from auction_bids even when the cached counter is wrong; frozen totals.
update public.listings set current_highest_bid_usd = 99999 where id = rlt.id('sold');
select rlt.end_auction(rlt.id('sold'));
select rlt.put('sold_lot', public.close_auction(rlt.id('sold'), 0.06, 0.2, 7));
do $$
declare
  v jsonb := rlt.get('sold_lot');
  r public.auction_results;
begin
  select * into r from public.auction_results where listing_id = rlt.id('sold');
  perform rlt.check(v ->> 'outcome' = 'sold' and v ->> 'status' = 'awaiting_payment', '(a) sold and awaiting payment');
  perform rlt.check(not (v ->> 'already_closed')::boolean, '(a) first close is not already_closed');
  perform rlt.check(r.invoice_number ~ '^RLI-[0-9]{4}-[0-9]{5}$', '(a) invoice number format: ' || coalesce(r.invoice_number, 'null'));
  perform rlt.check(r.hammer_price_usd = 12345.67, '(a) hammer is the highest bid row: ' || r.hammer_price_usd);
  perform rlt.check(r.premium_usd = 740.74 and r.vat_usd = 148.15 and r.total_usd = 13234.56,
                    '(a) premium/vat/total rounding: ' || r.premium_usd || '/' || r.vat_usd || '/' || r.total_usd);
  perform rlt.check(r.total_usd = r.hammer_price_usd + r.premium_usd + r.vat_usd, '(a) total = hammer + premium + vat');
  perform rlt.check(r.premium_usd = round(r.hammer_price_usd * 0.06, 2) and r.vat_usd = round(r.premium_usd * 0.2, 2), '(a) rounding rule');
  perform rlt.check(r.winner_id = rlt.id('bob') and r.winner_email = 'bob-10@example.com' and r.winner_paddle is not null, '(a) winner snapshot');
  perform rlt.check(r.payment_due_at = now() + interval '7 days', '(a) payment due in 7 days');
  perform rlt.check(r.vat_rate = 0.2 and r.premium_rate = 0.06, '(a) rates frozen');
  perform rlt.check(r.winner_notified_at is null and r.admin_notified_at is null, '(a) notices still due');
  perform rlt.check((select auction_closed_at from public.listings where id = rlt.id('sold')) is not null, '(a) listing marked closed');
end;
$$;

-- (b) Below reserve; (c) no bids; (d) showcase and non-approved lots are void.
select rlt.end_auction(rlt.id('rnm'));
select rlt.end_auction(rlt.id('nobids'));
select rlt.end_auction(rlt.id('showcase'));
update public.listings set moderation_status = 'archived' where id = rlt.id('archived');
select rlt.end_auction(rlt.id('archived'));
do $$
declare
  v_rnm  jsonb := public.close_auction(rlt.id('rnm'), 0.06, 0, 7);
  v_nob  jsonb := public.close_auction(rlt.id('nobids'), 0.06, 0, 7);
  v_show jsonb := public.close_auction(rlt.id('showcase'), 0.06, 0, 7);
  v_arch jsonb := public.close_auction(rlt.id('archived'), 0.06, 0, 7);
begin
  perform rlt.check(v_rnm ->> 'outcome' = 'reserve_not_met' and v_rnm ->> 'status' = 'reserve_not_met'
                    and v_rnm -> 'invoice_number' = 'null'::jsonb and v_rnm ->> 'winner_id' = rlt.id('alice')::text,
                    '(b) reserve not met, no invoice: ' || v_rnm::text);
  perform rlt.check(v_nob ->> 'outcome' = 'no_bids' and v_nob ->> 'status' = 'no_bids', '(c) no bids');
  perform rlt.check(v_show ->> 'outcome' = 'void' and v_show ->> 'status' = 'cancelled', '(d) showcase lot is void');
  perform rlt.check(v_arch ->> 'outcome' = 'void' and v_arch -> 'invoice_number' = 'null'::jsonb, '(d) archived auction is void');
  perform rlt.check((select winner_notified_at is not null from public.auction_results where listing_id = rlt.id('nobids')),
                    '(c) nothing to send to a winner for no_bids');
end;
$$;

-- (e) Closing twice returns the same result, with no second row or invoice number.
do $$
declare
  v_again jsonb := public.close_auction(rlt.id('sold'), 0.06, 0.2, 7);
begin
  perform rlt.check((v_again ->> 'already_closed')::boolean, '(e) second close is already_closed');
  perform rlt.check(v_again ->> 'invoice_number' = rlt.get('sold_lot') ->> 'invoice_number', '(e) same invoice number');
  perform rlt.check((select count(*) from public.auction_results where listing_id = rlt.id('sold')) = 1, '(e) one result row');
end;
$$;

-- Problem 5 after close: won (with invoice), lost, reserve not met, void.
select rlt.login(rlt.id('bob'));
set local role authenticated;
select rlt.put('bob_bids', public.my_bids());
reset role;
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.put('alice_bids', public.my_bids());
reset role;
select rlt.logout();
do $$
declare
  b_sold jsonb := (select b from jsonb_array_elements(rlt.get('bob_bids')) b where b ->> 'listing_id' = rlt.id('sold')::text);
  a_sold jsonb := (select b from jsonb_array_elements(rlt.get('alice_bids')) b where b ->> 'listing_id' = rlt.id('sold')::text);
  a_rnm  jsonb := (select b from jsonb_array_elements(rlt.get('alice_bids')) b where b ->> 'listing_id' = rlt.id('rnm')::text);
  a_arch jsonb := (select b from jsonb_array_elements(rlt.get('alice_bids')) b where b ->> 'listing_id' = rlt.id('archived')::text);
begin
  perform rlt.check(b_sold ->> 'status' = 'won' and b_sold ->> 'invoice_number' = rlt.get('sold_lot') ->> 'invoice_number'
                    and b_sold ->> 'payment_status' = 'awaiting_payment' and (b_sold ->> 'closed')::boolean,
                    'my_bids: winner sees won with the invoice number (' || b_sold::text || ')');
  perform rlt.check(a_sold ->> 'status' = 'lost' and a_sold -> 'invoice_number' = 'null'::jsonb, 'my_bids: other bidder sees lost');
  perform rlt.check(a_rnm ->> 'status' = 'reserve_not_met', 'my_bids: highest bidder below reserve sees reserve_not_met, never won');
  perform rlt.check(a_arch ->> 'status' = 'void', 'my_bids: void lot shows void');
  perform rlt.check((a_rnm ->> 'has_reserve')::boolean and not (a_rnm ->> 'reserve_met')::boolean, 'my_bids: reserve flags');
end;
$$;

-- auction_state after close: amounts for the winner only.
select rlt.login(rlt.id('bob'));
set local role authenticated;
select rlt.put('state_bob', public.auction_state(rlt.id('sold')));
reset role;
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.put('state_alice', public.auction_state(rlt.id('sold')));
reset role;
select rlt.logout();
do $$
declare
  b jsonb := rlt.get('state_bob');
  a jsonb := rlt.get('state_alice');
begin
  perform rlt.check((b ->> 'closed')::boolean and (b ->> 'ended')::boolean and b ->> 'outcome' = 'sold', 'state: closed and sold');
  perform rlt.check((b ->> 'i_am_winner')::boolean and (b ->> 'total_usd')::numeric = 13234.56
                    and b ->> 'settlement_status' = 'awaiting_payment', 'state: winner sees the total due');
  perform rlt.check(not (a ->> 'i_am_winner')::boolean and a -> 'total_usd' = 'null'::jsonb
                    and a -> 'invoice_number' = 'null'::jsonb, 'state: another bidder sees no amounts');
  perform rlt.check(public.auction_state(rlt.id('archived')) is not null, 'state: a closed lot stays visible after archive');
end;
$$;

-- (f) After close a bid is refused even if the end time is moved forward.
update public.listings set auction_end_time = now() + interval '1 hour' where id = rlt.id('sold');
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.expect_error(format('insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (%L, %L, 50000)',
                               rlt.id('sold'), rlt.id('alice')), '22023', 'This auction has closed');
-- (h) Bids cannot be deleted through the API.
select rlt.expect_error(format('delete from public.auction_bids where listing_id = %L', rlt.id('live')), '42501');
reset role;
select rlt.logout();

-- (g) Deleting the winning bid after close does not change the frozen result.
delete from public.auction_bids where listing_id = rlt.id('sold') and bid_amount_usd = 12345.67;
select rlt.check((select hammer_price_usd = 12345.67 and winner_id = rlt.id('bob') and total_usd = 13234.56
                    from public.auction_results where listing_id = rlt.id('sold')), '(g) result unchanged after bid deletion');

-- (i) close_due_auctions skips lots in the future; a lot moved into the future is not closed.
select rlt.end_auction(rlt.id('due'));
select rlt.end_auction(rlt.id('moved'));
update public.listings set auction_end_time = now() + interval '2 hours' where id = rlt.id('moved');
do $$
declare
  v_out jsonb := public.close_due_auctions(0.06, 0, 7);
begin
  perform rlt.check(exists (select 1 from jsonb_array_elements(v_out) x where x ->> 'listing_id' = rlt.id('due')::text),
                    '(i) the due lot was closed');
  perform rlt.check(not exists (select 1 from jsonb_array_elements(v_out) x
                                 where x ->> 'listing_id' in (rlt.id('future')::text, rlt.id('moved')::text, rlt.id('sold')::text)),
                    '(i) future and already closed lots are not in the output');
  perform rlt.check((select auction_closed_at is null from public.listings where id = rlt.id('future')), '(i) future lot still open');
  perform rlt.check(public.close_auction(rlt.id('moved'), 0.06, 0, 7) is null, '(i) close_auction returns null for a lot moved into the future');
  perform rlt.check(public.close_auction(rlt.id('live'), 0.06, 0, 7) is null, '(i) close_auction returns null for a live lot');
end;
$$;

-- (j) my_invoice: the winner gets it, another member gets null, a visitor is refused.
select rlt.login(rlt.id('bob'));
set local role authenticated;
select rlt.put('invoice_bob', public.my_invoice(rlt.get('sold_lot') ->> 'invoice_number'));
reset role;
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.check(public.my_invoice(rlt.get('sold_lot') ->> 'invoice_number') is null, '(j) another member gets null');
reset role;
select rlt.anon();
set local role anon;
select rlt.expect_error(format('select public.my_invoice(%L)', rlt.get('sold_lot') ->> 'invoice_number'), '42501');
reset role;
select rlt.logout();
select rlt.check((rlt.get('invoice_bob') ->> 'total_usd')::numeric = 13234.56
                 and rlt.get('invoice_bob') -> 'buyer' ->> 'email' = 'bob-10@example.com'
                 and (rlt.get('invoice_bob') ->> 'vat_rate')::numeric = 0.2, '(j) the winner reads the invoice');

-- (k) Notifications: a lazily closed lot is listed until its winner email is claimed.
do $$
declare
  v_id uuid := (rlt.get('sold_lot') ->> 'result_id')::uuid;
  v    jsonb;
begin
  v := (select x from jsonb_array_elements(public.pending_auction_notifications(500)) x where x ->> 'result_id' = v_id::text);
  perform rlt.check((v ->> 'winner_notice_due')::boolean and (v ->> 'admin_notice_due')::boolean, '(k) both notices due');
  perform rlt.check(public.claim_notification('auction_winner', v_id), '(k) first claim succeeds');
  perform rlt.check(not public.claim_notification('auction_winner', v_id), '(k) second claim fails');
  v := (select x from jsonb_array_elements(public.pending_auction_notifications(500)) x where x ->> 'result_id' = v_id::text);
  perform rlt.check(not (v ->> 'winner_notice_due')::boolean, '(k) winner notice no longer due after the claim');
  perform public.release_notification('auction_winner', v_id);
  v := (select x from jsonb_array_elements(public.pending_auction_notifications(500)) x where x ->> 'result_id' = v_id::text);
  perform rlt.check((v ->> 'winner_notice_due')::boolean, '(k) listed again after release');
  perform rlt.check(public.claim_notification('auction_admin', v_id), '(k) admin claim');
  perform rlt.check(public.claim_notification('auction_winner', v_id), '(k) winner claim again');
  perform rlt.check(not exists (select 1 from jsonb_array_elements(public.pending_auction_notifications(500)) x
                                 where x ->> 'result_id' = v_id::text), '(k) not listed once both are claimed');
  perform rlt.expect_error(format('select public.claim_notification(%L, %L)', 'nonsense', v_id), '22023');
end;
$$;

-- (l) Admin marks a result paid off-line (aal2 only), then it cannot change again.
select rlt.login(rlt.id('admin'), 'aal1');
set local role authenticated;
select rlt.expect_error(format('select public.admin_set_auction_result_status(%L, %L, %L)',
                               rlt.get('sold_lot') ->> 'result_id', 'paid', 'Paid by bank transfer'), '42501');
reset role;
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.expect_error(format('select public.admin_set_auction_result_status(%L, %L, %L)',
                               rlt.get('sold_lot') ->> 'result_id', 'paid', 'Paid by bank transfer'), '42501');
reset role;
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select rlt.put('marked', public.admin_set_auction_result_status((rlt.get('sold_lot') ->> 'result_id')::uuid, 'paid', 'Paid by bank transfer'));
select rlt.expect_error(format('select public.admin_set_auction_result_status(%L, %L, %L)',
                               rlt.get('sold_lot') ->> 'result_id', 'cancelled', 'Changed my mind'), '22023');
reset role;
select rlt.logout();
do $$
declare
  r public.auction_results;
  l public.listings;
begin
  select * into r from public.auction_results where listing_id = rlt.id('sold');
  select * into l from public.listings where id = rlt.id('sold');
  perform rlt.check(r.status = 'paid' and r.paid_at is not null and r.status_note = 'Paid by bank transfer', '(l) result marked paid with note');
  perform rlt.check(l.moderation_status = 'archived' and l.admin_notes like '%marked paid off-line%', '(l) listing archived with a note');
  perform rlt.check(exists (select 1 from public.audit_log a where a.action = 'auction_results.status_set'
                             and a.target_id = r.id::text and a.actor_role = 'admin'), '(l) admin action logged');
end;
$$;

-- (m, part 2) back-fill of a lot that ended before cut-over, already paid through Stripe.
do $$
declare
  v_lot uuid := rlt.listing(rlt.id('dealer'), 'timed_auction');
  v_n   int;
  r     public.auction_results;
begin
  perform rlt.bid(v_lot, rlt.id('bob'), 4000);
  perform rlt.end_auction(v_lot);
  insert into public.payments (stripe_session_id, kind, listing_id, amount_total, currency, status)
  values ('cs_test_backfill_10', 'auction_settlement', v_lot, 4240, 'usd', 'paid');
  v_n := public.backfill_auction_results(now());
  perform rlt.check(v_n >= 1, '(m) back-fill closed the lot');
  select * into r from public.auction_results where listing_id = v_lot;
  perform rlt.check(r.backfilled and r.outcome = 'sold' and r.status = 'paid' and r.payment_id is not null
                    and r.premium_rate = 0.06 and r.vat_rate = 0, '(m) back-filled and paid: ' || r.status);
  perform rlt.check(r.winner_notified_at is not null and r.admin_notified_at is not null, '(m) no email due for a back-filled lot');
  perform rlt.check(public.backfill_auction_results(now()) = 0, '(m) a second back-fill does nothing');
end;
$$;

-- (l2) A lot below its reserve has no frozen premium, VAT or invoice, so it cannot be marked paid;
-- an admin can still cancel it.
select rlt.put('rnm_result', to_jsonb((select id from public.auction_results where listing_id = rlt.id('rnm'))));
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select rlt.expect_error(format('select public.admin_set_auction_result_status(%L, %L, %L)',
                               rlt.id('rnm_result'), 'paid', 'Accepted below reserve'),
                        '22023', 'A lot whose reserve was not met cannot be marked paid');
select rlt.check(public.admin_set_auction_result_status(rlt.id('rnm_result'), 'cancelled', 'Seller declined the top bid') is not null,
                 '(l2) a reserve-not-met result can be cancelled');
reset role;
select rlt.logout();
select rlt.check((select status from public.auction_results where id = rlt.id('rnm_result')) = 'cancelled', '(l2) result cancelled');

-- (l3) Another member cannot read a result they did not win; the winner and an admin (aal2) can.
select rlt.login(rlt.id('alice'));
set local role authenticated;
select rlt.check((select count(*) from public.auction_results where listing_id = rlt.id('sold')) = 0, '(l3) another member sees no result');
reset role;
select rlt.login(rlt.id('bob'));
set local role authenticated;
select rlt.check((select count(*) from public.auction_results where listing_id = rlt.id('sold')) = 1, '(l3) the winner sees the result');
reset role;
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select rlt.check((select count(*) from public.auction_results where listing_id = rlt.id('sold')) = 1, '(l3) an admin sees the result');
reset role;
select rlt.logout();

-- (l4) Cancelling a result ends the winner's open settlement reservation; a payment made on that
-- session afterwards is flagged for a refund and never turns the result back into a sale.
do $$
declare
  v_lot  uuid := rlt.listing(rlt.id('dealer'), 'timed_auction');
  v_hold jsonb;
begin
  perform rlt.put('cancel_lot', to_jsonb(v_lot));
  perform rlt.bid(v_lot, rlt.id('bob'), 3000);
  perform rlt.end_auction(v_lot);
  perform rlt.put('cancel_result', to_jsonb((public.close_auction(v_lot, 0.06, 0, 7) ->> 'result_id')::uuid));
  v_hold := public.reserve_listing(v_lot, 'auction_settlement', 'bob-10@example.com', rlt.id('bob'));
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_cancel_10', now() + interval '35 minutes');
  perform rlt.put('cancel_hold', v_hold -> 'hold_id');
end;
$$;
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select public.admin_set_auction_result_status(rlt.id('cancel_result'), 'cancelled', 'Winner withdrew, cancelled');
reset role;
select rlt.logout();
do $$
declare
  v jsonb;
begin
  perform rlt.check((select status from public.listing_holds where id = rlt.id('cancel_hold')) = 'released', '(l4) cancel releases the settlement hold');
  v := public.apply_checkout_session('cs_cancel_10', 'pi_cancel_10', 'paid',
         jsonb_build_object('kind', 'auction_settlement', 'listing_id', rlt.id('cancel_lot')), 'bob-10@example.com', 3180, 'usd');
  perform rlt.check((v -> 'hold' ->> 'conflict')::boolean and v ->> 'needs_attention' = 'double_sale_refund_required',
                    '(l4) payment after cancel is flagged: ' || v::text);
  perform rlt.check((select status = 'cancelled' and status_note = 'Winner withdrew, cancelled' and payment_id is null
                       from public.auction_results where id = rlt.id('cancel_result')), '(l4) result stays cancelled');
  perform rlt.check((select moderation_status from public.listings where id = rlt.id('cancel_lot')) = 'approved', '(l4) listing not archived');
end;
$$;

-- Problem 10: a buyer may place at most 30 bids a minute through the database. Obviously invalid
-- bids are refused before the lot's row lock is taken.
do $$
begin
  perform rlt.put('rl_bidder', to_jsonb(rlt.user('ratelimit-10@example.com', true)));
  perform rlt.put('rl_lot', to_jsonb(rlt.listing(rlt.id('dealer'), 'timed_auction')));
end;
$$;
select rlt.login(rlt.id('rl_bidder'));
set local role authenticated;
do $$
begin
  for i in 1..30 loop
    insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (rlt.id('rl_lot'), rlt.id('rl_bidder'), 1000 * i);
  end loop;
end;
$$;
select rlt.expect_error(format('insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (%L, %L, 31000)',
                               rlt.id('rl_lot'), rlt.id('rl_bidder')), 'PT429');
select rlt.expect_error(format('insert into public.auction_bids (listing_id, bidder_id, bid_amount_usd) values (%L, %L, 500)',
                               rlt.id('rl_lot'), rlt.id('rl_bidder')), '22023', 'The minimum bid is now USD%');
reset role;
select rlt.logout();
select rlt.check((select bid_count from public.listings where id = rlt.id('rl_lot')) = 30, 'exactly 30 bids accepted');

-- Bad close arguments are refused.
select rlt.expect_error(format('select public.close_auction(%L, 0.9, 0, 7)', rlt.id('future')), '22023');
select rlt.expect_error(format('select public.close_auction(%L, 0.06, 0.5, 7)', rlt.id('future')), '22023');

rollback;
