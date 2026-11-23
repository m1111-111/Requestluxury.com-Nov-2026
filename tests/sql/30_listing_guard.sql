-- ============================================================================
-- Phase 1 database tests: listing guard (problems 4 and 11 g)
-- A live or closed auction cannot be edited or withdrawn by its dealer;
-- auction_closed_at is protected; large edits stay out of the audit log.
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

-- Fixtures: a dealer account that owns an approved dealer, its listings, a bidder and an admin.
do $$
declare
  v_owner  uuid := rlt.user('dealer-30@example.com', false, 'dealer');
  v_dealer uuid := rlt.dealer(v_owner);
begin
  perform rlt.put('owner', to_jsonb(v_owner));
  perform rlt.put('dealer', to_jsonb(v_dealer));
  perform rlt.put('bidder', to_jsonb(rlt.user('bidder-30@example.com', true)));
  perform rlt.put('admin', to_jsonb(rlt.user('admin-30@example.com', false, 'admin')));
  perform rlt.put('live', to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('ended', to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('quiet', to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('shop', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  perform rlt.put('big', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
end;
$$;
select rlt.bid(rlt.id('live'), rlt.id('bidder'), 1500);
select rlt.end_auction(rlt.id('ended'));

-- As the owning dealer, signed in with a password only (aal1).
select rlt.login(rlt.id('owner'), 'aal1');
set local role authenticated;
-- (a) An approved auction with a bid cannot be edited...
select rlt.expect_error(format('update public.listings set description = %L where id = %L', 'New text', rlt.id('live')),
                        '42501', 'This auction is live or closed and can no longer be edited. Please contact the concierge desk.');
-- (b) ...or withdrawn.
select rlt.expect_error(format('update public.listings set moderation_status = %L where id = %L', 'archived', rlt.id('live')),
                        '42501', 'This auction is live or closed and can no longer be edited.%');
-- (c) The same for an ended auction with no bids.
select rlt.expect_error(format('update public.listings set title = %L where id = %L', 'Renamed lot', rlt.id('ended')),
                        '42501', 'This auction is live or closed and can no longer be edited.%');
-- An auction with no bids that has not ended can still be edited (it returns to moderation).
update public.listings set title = 'Quiet lot renamed' where id = rlt.id('quiet');
-- (d) An approved non-auction listing can be edited and returns to pending_review.
update public.listings set title = 'Shop item renamed' where id = rlt.id('shop');
-- (e) A dealer cannot set auction_closed_at, on insert or on update.
insert into public.listings (dealer_id, title, slug, vertical, description, price_usd, sale_mode, country, city,
                             auction_end_time, starting_bid_usd, auction_closed_at)
values (rlt.id('dealer'), 'Dealer new lot', 'test-dealer-new-lot-30', 'horology', 'New lot.', 20000, 'timed_auction',
        'United Kingdom', 'London', now() + interval '2 days', 1000, now());
update public.listings set auction_closed_at = now() where id = rlt.id('quiet');
-- (g) A 10 KB description edit on an editable listing succeeds.
update public.listings set description = repeat('Long description. ', 600) where id = rlt.id('big');
reset role;
select rlt.logout();

do $$
begin
  perform rlt.check((select title = 'Quiet lot renamed' and moderation_status = 'pending_review' from public.listings where id = rlt.id('quiet')),
                    'an auction with no bids is editable and re-moderated');
  perform rlt.check((select title = 'Shop item renamed' and moderation_status = 'pending_review' from public.listings where id = rlt.id('shop')),
                    '(d) non-auction edit returns to pending_review');
  perform rlt.check((select auction_closed_at is null and moderation_status = 'pending_review' from public.listings where slug = 'test-dealer-new-lot-30'),
                    '(e) insert cannot set auction_closed_at');
  perform rlt.check((select auction_closed_at is null from public.listings where id = rlt.id('quiet')), '(e) update cannot set auction_closed_at');
  perform rlt.check((select description from public.listings where id = rlt.id('live')) = 'A test listing.', '(a) live lot unchanged');
  perform rlt.check((select moderation_status from public.listings where id = rlt.id('live')) = 'approved', '(b) live lot still approved');
  perform rlt.check((select char_length(description) >= 10000 from public.listings where id = rlt.id('big')), '(g) long description saved');
end;
$$;

-- (g) The audit row of that edit is small and has no description.
do $$
declare
  v public.audit_log;
begin
  select * into v from public.audit_log
   where action = 'listings.update' and target_id = rlt.id('big')::text
   order by id desc limit 1;
  perform rlt.check(v.id is not null and v.actor_role = 'dealer' and v.actor_id = rlt.id('owner'), '(g) dealer edit audited');
  perform rlt.check(pg_column_size(v.details) < 2000, '(g) audit row is small: ' || pg_column_size(v.details));
  perform rlt.check(v.details -> 'changed' ? 'description' and not (v.details -> 'new' ? 'description')
                    and not (v.details -> 'old' ? 'description'), '(g) description named but never stored');
  perform rlt.check(v.details -> 'new' ->> 'moderation_status' = 'pending_review', '(g) moderation change recorded');
end;
$$;

-- (f) An admin with a second factor can still edit a live auction.
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
update public.listings set description = 'Edited by the concierge desk.' where id = rlt.id('live');
reset role;
-- An admin without the second factor is treated as a dealer would be (no access to others' listings).
select rlt.login(rlt.id('admin'), 'aal1');
set local role authenticated;
update public.listings set description = 'Not allowed.' where id = rlt.id('live');
reset role;
select rlt.logout();
select rlt.check((select description = 'Edited by the concierge desk.' and moderation_status = 'approved'
                    from public.listings where id = rlt.id('live')), '(f) admin aal2 edit kept, aal1 edit had no effect');

rollback;
