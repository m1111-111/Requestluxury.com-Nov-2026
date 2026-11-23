-- ============================================================================
-- Phase 1 database tests: holds and payments (problems 2, 3 and 7)
-- reserve_listing, attach_hold_session, apply_checkout_session settlement rules,
-- payment status transitions, Stripe event ledger, notification claims.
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
  v_dealer uuid := rlt.dealer();
begin
  perform rlt.put('dealer', to_jsonb(v_dealer));
  perform rlt.put('buyer', to_jsonb(rlt.user('buyer-20@example.com', true)));
  perform rlt.put('x',  to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('y',  to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('z',  to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('w',  to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('rel', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('rel2', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('meta', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('bank', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('fail', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('exp',  to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('dep',  to_jsonb(rlt.listing(v_dealer, 'hold_deposit')));
  perform rlt.put('roll', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('rejected', to_jsonb(rlt.listing(v_dealer, 'direct_buy', p_status => 'rejected')));
  perform rlt.put('inquire', to_jsonb(rlt.listing(v_dealer, 'inquire_only')));
end;
$$;

-- (i) reserve_listing and the other money functions are service-only.
select rlt.anon();
set local role anon;
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('x'), 'direct_buy', 'a@example.com'), '42501');
reset role;
select rlt.login(rlt.id('buyer'));
set local role authenticated;
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('x'), 'direct_buy', 'a@example.com'), '42501');
select rlt.expect_error(format('select public.apply_checkout_session(%L, null, %L, %L::jsonb, null, 1, %L)', 'cs_x', 'paid', '{"kind":"direct_buy"}', 'usd'), '42501');
select rlt.expect_error(format('select public.stripe_event_begin(%L, %L)', 'evt_x', 't'), '42501');
select rlt.expect_error(format('select public.stripe_event_finish(%L, true)', 'evt_x'), '42501');
select rlt.expect_error(format('select public.claim_notification(%L, %L)', 'payment', gen_random_uuid()), '42501');
select rlt.expect_error(format('select public.release_notification(%L, %L)', 'payment', gen_random_uuid()), '42501');
select rlt.expect_error(format('select public.attach_hold_session(%L, %L, now())', gen_random_uuid(), 'cs_x'), '42501');
select rlt.expect_error('select public.release_expired_holds()', '42501');
select rlt.expect_error(format('select public.payment_status_allowed(%L, %L)', 'pending', 'paid'), '42501');
reset role;
select rlt.anon();
set local role anon;
select rlt.expect_error(format('select public.stripe_event_begin(%L, %L)', 'evt_x', 't'), '42501');
select rlt.expect_error(format('select public.apply_checkout_session(%L, null, %L, %L::jsonb, null, 1, %L)', 'cs_x', 'paid', '{"kind":"direct_buy"}', 'usd'), '42501');
-- (h) listing_availability is public.
select rlt.check(public.listing_availability(rlt.id('x')) ->> 'status' = 'available', '(h) anon can read availability');
reset role;
select rlt.logout();

-- Kind must match the listing's sale mode.
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('inquire'), 'direct_buy', 'a@example.com'), '22023');
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('x'), 'hold_deposit', 'a@example.com'), '22023');
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('rejected'), 'direct_buy', 'a@example.com'), '22023');

-- (a) Two buyers: the second is refused with PT409 and the ISO expiry in the detail.
select rlt.put('hold_a', public.reserve_listing(rlt.id('x'), 'direct_buy', 'Alice-20@Example.com'));
do $$
declare
  v_hold   jsonb := rlt.get('hold_a');
  v_detail text;
begin
  perform rlt.check(not (v_hold ->> 'existing')::boolean and v_hold -> 'stripe_session_id' = 'null'::jsonb, '(a) new hold');
  perform rlt.check((select buyer_email from public.listing_holds where id = (v_hold ->> 'hold_id')::uuid) = 'alice-20@example.com',
                    '(a) email stored lower-case');
  v_detail := rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('x'), 'direct_buy', 'bob-20@example.com'), 'PT409');
  perform rlt.check(v_detail ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$'
                    and v_detail = to_char((now() + interval '40 minutes') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
                    '(a) PT409 detail is the ISO expiry: ' || v_detail);
  -- (b) The same buyer and kind get the same hold back.
  v_hold := public.reserve_listing(rlt.id('x'), 'direct_buy', 'alice-20@example.com');
  perform rlt.check((v_hold ->> 'existing')::boolean and v_hold ->> 'hold_id' = rlt.get('hold_a') ->> 'hold_id'
                    and v_hold ->> 'created_at' is not null, '(b) existing hold returned');
end;
$$;

-- (m) One email cannot hold a second item while the first is unpaid.
select rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('y'), 'direct_buy', 'alice-20@example.com'),
                        'PT429', 'You already have another item reserved.%');

-- (l) attach_hold_session: once only; the hold then ends 5 minutes after the session.
do $$
declare
  v_hold uuid := (rlt.get('hold_a') ->> 'hold_id')::uuid;
begin
  perform rlt.check(public.attach_hold_session(v_hold, 'cs_a', now() + interval '35 minutes'), '(l) first attach');
  perform rlt.check(not public.attach_hold_session(v_hold, 'cs_a_second', now() + interval '35 minutes'), '(l) second attach refused');
  perform rlt.check((select stripe_session_id = 'cs_a' and expires_at = now() + interval '40 minutes'
                       from public.listing_holds where id = v_hold), '(l) session kept, expiry = session + 5 minutes');
  perform rlt.check((public.reserve_listing(rlt.id('x'), 'direct_buy', 'alice-20@example.com') ->> 'stripe_session_id') = 'cs_a',
                    '(l) the existing hold carries its session');
end;
$$;

-- (h) Reserved while held.
select rlt.check(public.listing_availability(rlt.id('x')) ->> 'status' = 'reserved'
                 and (public.listing_availability(rlt.id('x')) ->> 'reserved_until')::timestamptz = now() + interval '40 minutes',
                 '(h) reserved until the hold expiry');
select rlt.check(public.listing_availability(gen_random_uuid()) is null, '(h) unknown listing gives null');
select rlt.check(public.listing_availability(rlt.id('rejected')) is null, '(h) rejected listing gives null');

-- (d) A paid direct buy converts the hold, archives the listing and appends to admin_notes.
update public.listings set admin_notes = 'Existing note.' where id = rlt.id('x');
select public.create_lead('asset_inquiry', 'Alice', 'alice-20@example.com', null, null, rlt.id('x'), '{}'::jsonb) is not null;
select rlt.put('lead_x', to_jsonb((select lead_reference_code from public.leads where listing_id = rlt.id('x') limit 1)));
do $$
declare
  v jsonb;
begin
  v := public.apply_checkout_session('cs_a', 'pi_a', 'paid',
         jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('x'), 'hold_id', rlt.get('hold_a') ->> 'hold_id',
                            'lead_reference', rlt.get('lead_x') #>> '{}'),
         'alice-20@example.com', 20700, 'usd');
  perform rlt.check((v ->> 'changed')::boolean and v ->> 'status' = 'paid' and v -> 'previous_status' = 'null'::jsonb, '(d) changed to paid');
  perform rlt.check(v -> 'hold' ->> 'status' = 'converted' and not (v -> 'hold' ->> 'conflict')::boolean, '(d) hold converted');
  perform rlt.check((select moderation_status = 'archived' and admin_notes like 'Existing note.%Sold through Stripe checkout cs_a on %'
                       from public.listings where id = rlt.id('x')), '(d) listing archived and note appended');
  perform rlt.check((select admin_status from public.leads where lead_reference_code = rlt.get('lead_x') #>> '{}') = 'closed_won',
                    '(d) lead closed won');
  perform rlt.check(public.listing_availability(rlt.id('x')) ->> 'status' = 'sold', '(h) sold after conversion');
  perform rlt.check((select hold_id = (rlt.get('hold_a') ->> 'hold_id')::uuid from public.payments where stripe_session_id = 'cs_a'),
                    '(d) payment linked to its hold');
  -- PT410 once sold.
  perform rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('x'), 'direct_buy', 'carol-20@example.com'), 'PT410');
  -- (e) A second paid session for the same item is a conflict, never a second sale.
  v := public.apply_checkout_session('cs_b', 'pi_b', 'paid',
         jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('x')), 'bob-20@example.com', 20700, 'usd');
  perform rlt.check((v -> 'hold' ->> 'conflict')::boolean and v ->> 'needs_attention' = 'double_sale_refund_required',
                    '(e) conflict flagged: ' || v::text);
  perform rlt.check((select count(*) from public.listing_holds where listing_id = rlt.id('x') and status = 'converted') = 1,
                    '(e) one converted hold');
  -- Problem 3 (a): a late "completed (unpaid)" after paid changes nothing.
  v := public.apply_checkout_session('cs_a', 'pi_a', 'pending',
         jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('x')), 'alice-20@example.com', 20700, 'usd');
  perform rlt.check(not (v ->> 'changed')::boolean and v ->> 'status' = 'paid' and v ->> 'previous_status' = 'paid',
                    '(3a) pending after paid is ignored');
end;
$$;

-- Problem 3 (a) continued: pending then paid.
do $$
declare
  v jsonb;
begin
  v := public.apply_checkout_session('cs_p3', null, 'pending', '{"kind":"showroom_deposit"}'::jsonb, 'p3@example.com', 100, 'gbp');
  perform rlt.check((v ->> 'changed')::boolean and v ->> 'status' = 'pending' and v -> 'hold' = 'null'::jsonb, '(3a) first pending');
  v := public.apply_checkout_session('cs_p3', 'pi_p3', 'paid', '{"kind":"showroom_deposit"}'::jsonb, 'p3@example.com', 100, 'gbp');
  perform rlt.check((v ->> 'changed')::boolean and v ->> 'previous_status' = 'pending' and v ->> 'status' = 'paid', '(3a) pending to paid');
  v := public.apply_checkout_session('cs_p3', 'pi_p3', 'pending', '{"kind":"showroom_deposit"}'::jsonb, 'p3@example.com', 100, 'gbp');
  perform rlt.check(not (v ->> 'changed')::boolean and v ->> 'status' = 'paid', '(3a) pending again does not change paid');
  v := public.apply_checkout_session('cs_p3', 'pi_p3', 'paid', '{"kind":"showroom_deposit"}'::jsonb, 'p3@example.com', 100, 'gbp');
  perform rlt.check(not (v ->> 'changed')::boolean, '(3a) repeated paid is not a change');
  -- Unknown kind: ignored, nothing written.
  v := public.apply_checkout_session('cs_unknown', null, 'paid', '{"kind":"lottery"}'::jsonb, null, 1, 'gbp');
  perform rlt.check((v ->> 'ignored')::boolean and not exists (select 1 from public.payments where stripe_session_id = 'cs_unknown'),
                    'unknown kind is ignored');
  perform rlt.expect_error(format('select public.apply_checkout_session(%L, null, %L, %L::jsonb, null, 1, %L)',
                                  'cs_bad', 'refunded', '{"kind":"direct_buy"}', 'usd'), '22023');
end;
$$;

-- Problem 3 (b) and (c): the trigger keeps status transitions legal.
update public.payments set status = 'pending' where stripe_session_id = 'cs_p3';
select rlt.check((select status from public.payments where stripe_session_id = 'cs_p3') = 'paid', '(3b) paid cannot return to pending');
update public.payments set status = 'refunded' where stripe_session_id = 'cs_p3';
select rlt.check((select status from public.payments where stripe_session_id = 'cs_p3') = 'refunded', '(3c) paid to refunded allowed');
update public.payments set status = 'paid' where stripe_session_id = 'cs_p3';
select rlt.check((select status from public.payments where stripe_session_id = 'cs_p3') = 'refunded', '(3c) refunded is final');
do $$
begin
  perform rlt.check(public.payment_status_allowed('pending', 'paid') and public.payment_status_allowed('pending', 'failed')
                    and public.payment_status_allowed('pending', 'expired') and public.payment_status_allowed('failed', 'paid')
                    and public.payment_status_allowed('expired', 'paid') and public.payment_status_allowed('paid', 'refunded')
                    and public.payment_status_allowed('paid', 'paid'), 'allowed transitions');
  perform rlt.check(not public.payment_status_allowed('paid', 'pending') and not public.payment_status_allowed('refunded', 'paid')
                    and not public.payment_status_allowed('paid', 'failed') and not public.payment_status_allowed('failed', 'pending')
                    and not public.payment_status_allowed('expired', 'failed') and not public.payment_status_allowed(null, 'paid'),
                    'refused transitions');
end;
$$;

-- (3g) claim_notification('payment'): once per status.
do $$
declare
  v_id uuid := (select id from public.payments where stripe_session_id = 'cs_b');
begin
  perform rlt.check(public.claim_notification('payment', v_id), '(3g) first claim for paid');
  perform rlt.check(not public.claim_notification('payment', v_id), '(3g) same status again refused');
  perform rlt.check(public.claim_notification('payment_attention', v_id), '(3g) attention email claimed');
  perform rlt.check(not public.claim_notification('payment_attention', v_id), '(3g) attention email once');
  update public.payments set status = 'refunded' where id = v_id;
  perform rlt.check(public.claim_notification('payment', v_id), '(3g) a new status can be claimed');
  perform public.release_notification('payment', v_id);
  perform rlt.check(public.claim_notification('payment', v_id), '(3g) claim again after release');
  perform rlt.check(not public.claim_notification('payment_attention', (select id from public.payments where stripe_session_id = 'cs_a')),
                    '(3g) no attention email without needs_attention');
end;
$$;

-- (3d) Stripe event ledger.
do $$
begin
  perform rlt.check(public.stripe_event_begin('evt_1', 'checkout.session.completed') = 'process', '(3d) first begin processes');
  perform rlt.check(public.stripe_event_begin('evt_1', 'checkout.session.completed') = 'busy', '(3d) busy within the lease');
  perform public.stripe_event_finish('evt_1', false, repeat('x', 2000));
  perform rlt.check((select char_length(last_error) = 1000 and claimed_at is null from public.stripe_events where id = 'evt_1'),
                    '(3d) failure recorded, error cut to 1000 characters');
  perform rlt.check(public.stripe_event_begin('evt_1', 'checkout.session.completed') = 'process', '(3d) process again after a failure');
  update public.stripe_events set claimed_at = now() - interval '6 minutes' where id = 'evt_1';
  perform rlt.check(public.stripe_event_begin('evt_1', 'checkout.session.completed') = 'process', '(3d) process again after the lease');
  perform rlt.check((select attempts from public.stripe_events where id = 'evt_1') = 3, '(3d) attempts counted');
  perform public.stripe_event_finish('evt_1', true);
  perform rlt.check(public.stripe_event_begin('evt_1', 'checkout.session.completed') = 'done', '(3d) done after success');
end;
$$;

-- (c) An expired hold is released when another buyer reserves.
do $$
declare
  v_first jsonb := public.reserve_listing(rlt.id('y'), 'direct_buy', 'first-20@example.com');
  v_next  jsonb;
begin
  update public.listing_holds set expires_at = now() - interval '1 minute' where id = (v_first ->> 'hold_id')::uuid;
  perform rlt.check(public.listing_availability(rlt.id('y')) ->> 'status' = 'available', '(h) an expired hold is not shown as reserved');
  v_next := public.reserve_listing(rlt.id('y'), 'direct_buy', 'second-20@example.com');
  perform rlt.check(not (v_next ->> 'existing')::boolean, '(c) new buyer reserves');
  perform rlt.check((select status from public.listing_holds where id = (v_first ->> 'hold_id')::uuid) = 'released', '(c) old hold released');
  -- (m) an expired-and-released hold does not block its email elsewhere.
  perform rlt.check(public.reserve_listing(rlt.id('z'), 'direct_buy', 'first-20@example.com') is not null, '(m) released hold does not count');
end;
$$;

-- (f) expired and failed release an active hold.
do $$
declare
  v_fail jsonb := public.reserve_listing(rlt.id('fail'), 'direct_buy', 'fail-20@example.com');
  v_exp  jsonb := public.reserve_listing(rlt.id('exp'), 'direct_buy', 'exp-20@example.com');
  v      jsonb;
begin
  perform public.attach_hold_session((v_fail ->> 'hold_id')::uuid, 'cs_fail', now() + interval '35 minutes');
  perform public.attach_hold_session((v_exp ->> 'hold_id')::uuid, 'cs_exp', now() + interval '35 minutes');
  v := public.apply_checkout_session('cs_fail', null, 'failed', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('fail')), null, 100, 'usd');
  perform rlt.check(v -> 'hold' ->> 'status' = 'released', '(f) failed releases');
  v := public.apply_checkout_session('cs_exp', null, 'expired', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('exp')), null, 100, 'usd');
  perform rlt.check(v -> 'hold' ->> 'status' = 'released', '(f) expired releases');
  perform rlt.check(public.listing_availability(rlt.id('exp')) ->> 'status' = 'available', '(f) available again');
end;
$$;

-- (g) A bank transfer keeps the hold until it is paid or fails; it never expires on its own.
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('bank'), 'direct_buy', 'bank-20@example.com');
  v      jsonb;
  h      public.listing_holds;
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_bank', now() + interval '35 minutes');
  v := public.apply_checkout_session('cs_bank', null, 'pending', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('bank')), null, 100, 'usd');
  select * into h from public.listing_holds where id = (v_hold ->> 'hold_id')::uuid;
  perform rlt.check(h.payment_pending_at is not null and h.expires_at is null and h.status = 'active', '(g) pending keeps the hold, no expiry');
  perform rlt.check(public.listing_availability(rlt.id('bank')) ->> 'status' = 'reserved'
                    and public.listing_availability(rlt.id('bank')) -> 'reserved_until' = 'null'::jsonb, '(h) reserved with no end');
  perform public.release_expired_holds();
  perform rlt.check((select status from public.listing_holds where id = h.id) = 'active', '(g) release_expired_holds leaves it');
  perform rlt.check(rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('bank'), 'direct_buy', 'other-20@example.com'), 'PT409') = '',
                    '(g) PT409 detail is empty while a bank transfer is pending');
  -- (m) a pending bank transfer does not block the same email elsewhere.
  perform rlt.check(public.reserve_listing(rlt.id('rel2'), 'direct_buy', 'bank-20@example.com') is not null, '(m) pending hold does not count');
  perform public.release_listing_hold((public.reserve_listing(rlt.id('rel2'), 'direct_buy', 'bank-20@example.com') ->> 'hold_id')::uuid);
  v := public.apply_checkout_session('cs_bank', null, 'failed', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('bank')), null, 100, 'usd');
  perform rlt.check((select status from public.listing_holds where id = h.id) = 'released', '(g) failed afterwards releases');
end;
$$;

-- (j) A paid session on a released hold re-converts it when nobody else holds the item...
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('rel'), 'direct_buy', 'late-20@example.com');
  v      jsonb;
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_late', now() + interval '35 minutes');
  perform public.release_listing_hold((v_hold ->> 'hold_id')::uuid);
  v := public.apply_checkout_session('cs_late', null, 'paid', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('rel')), null, 100, 'usd');
  perform rlt.check(v -> 'hold' ->> 'status' = 'converted' and not (v -> 'hold' ->> 'conflict')::boolean, '(j) released hold re-converted');
end;
$$;
-- ...and is a conflict, without raising, when another buyer holds it.
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('rel2'), 'direct_buy', 'late2-20@example.com');
  v      jsonb;
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_late2', now() + interval '35 minutes');
  perform public.release_listing_hold((v_hold ->> 'hold_id')::uuid);
  perform public.reserve_listing(rlt.id('rel2'), 'direct_buy', 'someone-else-20@example.com');
  v := public.apply_checkout_session('cs_late2', null, 'paid', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('rel2')), null, 100, 'usd');
  perform rlt.check((v -> 'hold' ->> 'conflict')::boolean and v ->> 'needs_attention' = 'double_sale_refund_required', '(j) conflict');
  perform rlt.check((select moderation_status from public.listings where id = rlt.id('rel2')) = 'approved', '(j) listing untouched');
end;
$$;

-- (k) A paid session found by metadata.hold_id when the hold has no session settles that hold.
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('meta'), 'direct_buy', 'meta-20@example.com');
  v      jsonb;
begin
  v := public.apply_checkout_session('cs_meta', null, 'paid',
         jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('meta'), 'hold_id', v_hold ->> 'hold_id'), null, 100, 'usd');
  perform rlt.check(v -> 'hold' ->> 'hold_id' = v_hold ->> 'hold_id' and v -> 'hold' ->> 'status' = 'converted', '(k) settled by metadata');
  perform rlt.check((select stripe_session_id from public.listing_holds where id = (v_hold ->> 'hold_id')::uuid) = 'cs_meta', '(k) session recorded');
end;
$$;

-- Problem 7: a paid hold deposit keeps the item for hold_period_days; then it is released.
update public.listings set hold_period_days = 14 where id = rlt.id('dep');
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('dep'), 'hold_deposit', 'dep-20@example.com');
  v      jsonb;
  h      public.listing_holds;
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_dep', now() + interval '35 minutes');
  v := public.apply_checkout_session('cs_dep', null, 'paid', jsonb_build_object('kind', 'hold_deposit', 'listing_id', rlt.id('dep')), null, 500, 'usd');
  select * into h from public.listing_holds where id = (v_hold ->> 'hold_id')::uuid;
  perform rlt.check(h.status = 'active' and h.deposit_paid_at is not null and h.expires_at = now() + interval '14 days',
                    '(7) deposit keeps the hold for 14 days');
  perform rlt.check((select moderation_status from public.listings where id = rlt.id('dep')) = 'approved', '(7) a deposit does not archive');
  perform rlt.expect_error(format('select public.reserve_listing(%L, %L, %L)', rlt.id('dep'), 'hold_deposit', 'other-20@example.com'), 'PT409');
  -- (m) a hold with a paid deposit does not block the same email elsewhere.
  v := public.reserve_listing(rlt.id('w'), 'direct_buy', 'dep-20@example.com');
  perform rlt.check(not (v ->> 'existing')::boolean, '(m) a hold with a paid deposit does not count');
  perform public.release_listing_hold((v ->> 'hold_id')::uuid);
  update public.listing_holds set expires_at = now() - interval '1 minute' where id = h.id;
  perform rlt.check(public.release_expired_holds() >= 1, '(7) release_expired_holds releases it');
  perform rlt.check(public.listing_availability(rlt.id('dep')) ->> 'status' = 'available', '(7) available again');
end;
$$;

-- (3f) A failing side effect rolls the whole settlement back; the retry then succeeds.
do $$
declare
  v_hold jsonb := public.reserve_listing(rlt.id('roll'), 'direct_buy', 'roll-20@example.com');
  v      jsonb;
begin
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_roll', now() + interval '35 minutes');
  execute format('alter table public.listings add constraint rlt_no_archive check (moderation_status <> %L or id <> %L) not valid',
                 'archived', rlt.id('roll'));
  perform rlt.expect_error(format('select public.apply_checkout_session(%L, null, %L, %L::jsonb, null, 100, %L)', 'cs_roll', 'paid',
                                  jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('roll'))::text, 'usd'), '23514');
  perform rlt.check(not exists (select 1 from public.payments where stripe_session_id = 'cs_roll'), '(3f) no payment row kept');
  perform rlt.check((select status from public.listing_holds where id = (v_hold ->> 'hold_id')::uuid) = 'active', '(3f) hold untouched');
  alter table public.listings drop constraint rlt_no_archive;
  v := public.apply_checkout_session('cs_roll', null, 'paid', jsonb_build_object('kind', 'direct_buy', 'listing_id', rlt.id('roll')), null, 100, 'usd');
  perform rlt.check((v ->> 'changed')::boolean and (select moderation_status from public.listings where id = rlt.id('roll')) = 'archived',
                    '(3f) the retry applies everything');
end;
$$;

-- (n) The partial unique indexes exist and work.
do $$
declare
  v_l uuid := rlt.id('z');
begin
  perform rlt.check(exists (select 1 from pg_indexes where indexname = 'listing_holds_one_active'), '(n) one-active index exists');
  perform rlt.check(exists (select 1 from pg_indexes where indexname = 'listing_holds_one_sale'), '(n) one-sale index exists');
  delete from public.listing_holds where listing_id = v_l;
  insert into public.listing_holds (listing_id, kind, buyer_email, expires_at) values (v_l, 'direct_buy', 'n1@example.com', now() + interval '1 hour');
  perform rlt.expect_error(format('insert into public.listing_holds (listing_id, kind, buyer_email) values (%L, %L, %L)',
                                  v_l, 'direct_buy', 'n2@example.com'), '23505');
  update public.listing_holds set status = 'converted' where listing_id = v_l;
  perform rlt.expect_error(format('insert into public.listing_holds (listing_id, kind, buyer_email, status) values (%L, %L, %L, %L)',
                                  v_l, 'auction_settlement', 'n3@example.com', 'converted'), '23505');
  -- A converted hold deposit does not count as a sale.
  insert into public.listing_holds (listing_id, kind, buyer_email, status) values (v_l, 'hold_deposit', 'n4@example.com', 'converted');
end;
$$;

-- Auction settlement holds: only the winner, only while awaiting payment.
do $$
declare
  v_winner uuid := rlt.user('winner-20@example.com', true);
  v_loser  uuid := rlt.user('loser-20@example.com', true);
  v_lot    uuid := rlt.listing(rlt.id('dealer'), 'timed_auction');
  v_close  jsonb;
  v_hold   jsonb;
  v        jsonb;
begin
  perform rlt.bid(v_lot, v_loser, 1000);
  perform rlt.bid(v_lot, v_winner, 2000);
  perform rlt.end_auction(v_lot);
  v_close := public.close_auction(v_lot, 0.06, 0, 7);
  perform rlt.expect_error(format('select public.reserve_listing(%L, %L, %L, %L)', v_lot, 'auction_settlement', 'loser-20@example.com', v_loser), '42501');
  v_hold := public.reserve_listing(v_lot, 'auction_settlement', 'winner-20@example.com', v_winner);
  perform public.attach_hold_session((v_hold ->> 'hold_id')::uuid, 'cs_settle', now() + interval '35 minutes');
  v := public.apply_checkout_session('cs_settle', 'pi_settle', 'paid',
         jsonb_build_object('kind', 'auction_settlement', 'listing_id', v_lot), 'winner-20@example.com', 2120, 'usd');
  perform rlt.check(v -> 'hold' ->> 'status' = 'converted', 'settlement converts the hold');
  perform rlt.check((select status = 'paid' and payment_id = (v ->> 'payment_id')::uuid and paid_at is not null
                       from public.auction_results where listing_id = v_lot), 'settlement marks the result paid');
  perform rlt.expect_error(format('select public.reserve_listing(%L, %L, %L, %L)', v_lot, 'auction_settlement', 'winner-20@example.com', v_winner), 'PT410');
end;
$$;

-- An admin sees active holds; another member sees none.
select rlt.login(rlt.id('buyer'));
set local role authenticated;
select rlt.check((select count(*) from public.listing_holds) = 0, 'a member cannot read holds');
reset role;
select rlt.logout();

rollback;
