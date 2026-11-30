-- ============================================================================
-- Phase 1 database tests: admin MFA and audit log (problem 11)
-- is_admin() needs aal2; what the audit log records, for whom, and that
-- nobody can change it.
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
  v_pending uuid := gen_random_uuid();
begin
  perform rlt.put('admin', to_jsonb(rlt.user('admin-50@example.com', false, 'admin')));
  perform rlt.put('member', to_jsonb(rlt.user('member-50@example.com', true)));
  perform rlt.put('dealer', to_jsonb(v_dealer));
  perform rlt.put('lot', to_jsonb(rlt.listing(v_dealer, 'timed_auction')));
  perform rlt.put('shop', to_jsonb(rlt.listing(v_dealer, 'direct_buy')));
  insert into public.dealers (id, company_name, slug, country, city, contact_email, status)
  values (v_pending, 'Pending Dealer 50', 'pending-dealer-50', 'France', 'Paris', 'pending-50@example.com', 'pending_review');
  perform rlt.put('pending_dealer', to_jsonb(v_pending));
  insert into public.sponsors (name, slug, headline, target_url) values ('Sponsor 50', 'sponsor-50', 'Headline', '/');
end;
$$;

-- (j) A visitor's lead (through the service role) writes no leads audit row.
select rlt.service();
set local role service_role;
select rlt.put('lead', public.create_lead('asset_inquiry', 'Visitor', 'visitor-50@example.com', null, null, rlt.id('shop')));
reset role;
select rlt.logout();
select rlt.check(not exists (select 1 from public.audit_log where target_id = rlt.get('lead') ->> 'id'), '(j) no audit row for a new lead');

-- (a) An admin signed in with a password only (aal1) is not an admin.
select rlt.login(rlt.id('admin'), 'aal1');
set local role authenticated;
select rlt.check(not public.is_admin(), '(a) is_admin() false at aal1');
select rlt.check((select count(*) from public.leads) = 0, '(a) leads hidden at aal1');
select rlt.check(public.admin_overview() is null, '(a) admin_overview() null at aal1');
select rlt.check(public.admin_money_attention() is null, '(a) admin_money_attention() null at aal1');
select rlt.expect_error(format('select public.log_admin_action(%L)', 'admin.test'), '42501');
reset role;

-- (a2) aal2 is not enough on its own: the authenticator-app (TOTP) proof must be under 12 hours old,
-- the same rule as the /admin pages (lib/admin-access.ts).
select set_config('request.jwt.claims', json_build_object('sub', rlt.id('admin'), 'role', 'authenticated', 'aal', 'aal2',
  'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now() - interval '30 days')::bigint)))::text, true);
set local role authenticated;
select rlt.check(not public.is_admin(), '(a2) is_admin() false with a TOTP proof 30 days old');
select rlt.check((select count(*) from public.leads) = 0, '(a2) leads hidden with a stale TOTP proof');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', rlt.id('admin'), 'role', 'authenticated', 'aal', 'aal2',
  'amr', json_build_array(json_build_object('method', 'totp', 'timestamp', extract(epoch from now() - interval '11 hours')::bigint)))::text, true);
set local role authenticated;
select rlt.check(public.is_admin(), '(a2) is_admin() true with a TOTP proof 11 hours old');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', rlt.id('admin'), 'role', 'authenticated', 'aal', 'aal2',
  'amr', json_build_array(json_build_object('method', 'password', 'timestamp', extract(epoch from now())::bigint)))::text, true);
set local role authenticated;
select rlt.check(not public.is_admin(), '(a2) is_admin() false at aal2 without a TOTP proof');
reset role;
select set_config('request.jwt.claims', json_build_object('sub', rlt.id('admin'), 'role', 'authenticated', 'aal', 'aal2')::text, true);
set local role authenticated;
select rlt.check(not public.is_admin(), '(a2) is_admin() false at aal2 with no amr claim');
reset role;
select rlt.logout();

-- (b) With the second factor (aal2) the admin has full access.
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
select rlt.check(public.is_admin(), '(b) is_admin() true at aal2');
select rlt.check((select count(*) from public.leads) >= 1, '(b) leads visible at aal2');
select rlt.check(public.admin_overview() ? 'auctions_awaiting_payment' and public.admin_overview() ? 'emails_failed_7d'
                 and public.admin_overview() ? 'holds_active' and public.admin_overview() ? 'payments_needing_attention'
                 and public.admin_overview() ? 'auctions_overdue', '(b) new overview counters');
select rlt.check(public.admin_money_attention() ?& array['payments', 'holds', 'results'], '(b) money attention lists');
-- (c) Approving a dealer is audited.
update public.dealers set status = 'approved' where id = rlt.id('pending_dealer');
-- (j) An admin status change on a lead is audited.
update public.leads set admin_status = 'forwarded_to_dealer' where id = (rlt.get('lead') ->> 'id')::uuid;
-- (k) Long values are cut to 200 characters; private columns never appear.
update public.sponsors set name = repeat('N', 300) where slug = 'sponsor-50';
update public.listings
   set description = 'Changed by the admin', specs = '{"a":1}'::jsonb, images = array['https://example.com/x.jpg'],
       admin_notes = 'Private note', reserve_price_usd = 5000, title = 'Retitled by the admin'
 where id = rlt.id('lot');
select public.log_admin_action('admin.mfa_verified', 'profile', rlt.id('admin')::text,
                               jsonb_build_object('note', repeat('z', 500), 'count', 3));
-- (e) Even an admin cannot change or remove the audit log.
select rlt.expect_error('update public.audit_log set action = ''x.y''', '42501');
select rlt.expect_error('delete from public.audit_log', '42501');
select rlt.check((select count(*) from public.audit_log) > 0, '(e) the admin can read the audit log');
reset role;
select rlt.logout();

do $$
declare
  v public.audit_log;
begin
  select * into v from public.audit_log where action = 'dealers.update' and target_id = rlt.id('pending_dealer')::text;
  perform rlt.check(v.id is not null and v.actor_role = 'admin' and v.actor_id = rlt.id('admin') and v.actor_email = 'admin-50@example.com',
                    '(c) dealer approval audited with the admin as actor');
  perform rlt.check(v.details -> 'changed' ? 'status' and v.details -> 'new' ->> 'status' = 'approved'
                    and v.details -> 'old' ->> 'status' = 'pending_review', '(c) details: ' || v.details::text);
  perform rlt.check((select count(*) from public.audit_log where action = 'dealers.update' and target_id = rlt.id('pending_dealer')::text) = 1,
                    '(c) exactly one row');
  perform rlt.check(exists (select 1 from public.audit_log where action = 'leads.update'
                             and target_id = rlt.get('lead') ->> 'id' and details -> 'new' ->> 'admin_status' = 'forwarded_to_dealer'),
                    '(j) admin lead change audited');

  select * into v from public.audit_log where action = 'sponsors.update' order by id desc limit 1;
  perform rlt.check(char_length(v.details -> 'new' ->> 'name') = 200, '(k) long text cut to 200 characters');
  select * into v from public.audit_log where action = 'listings.update' and target_id = rlt.id('lot')::text order by id desc limit 1;
  perform rlt.check(v.details -> 'new' ->> 'title' = 'Retitled by the admin', '(k) allowed column recorded');
  perform rlt.check(not (v.details -> 'new' ?| array['description', 'specs', 'images', 'admin_notes', 'reserve_price_usd', 'search_tsv'])
                    and not (v.details -> 'old' ?| array['description', 'specs', 'images', 'admin_notes', 'reserve_price_usd', 'search_tsv']),
                    '(k) private columns never stored: ' || v.details::text);
  select * into v from public.audit_log where action = 'admin.mfa_verified' order by id desc limit 1;
  perform rlt.check(v.actor_role = 'admin' and char_length(v.details ->> 'note') = 200 and (v.details ->> 'count')::int = 3,
                    'log_admin_action stores a trimmed event');
end;
$$;

-- (d) A member cannot read or write the audit log; (f) nor record admin actions.
select rlt.login(rlt.id('member'));
set local role authenticated;
select rlt.check((select count(*) from public.audit_log) = 0, '(d) a member reads no audit rows');
select rlt.expect_error('insert into public.audit_log (actor_role, action) values (''admin'', ''x.y'')', '42501');
select rlt.expect_error('update public.audit_log set action = ''x.y''', '42501');
select rlt.expect_error('delete from public.audit_log', '42501');
select rlt.expect_error(format('select public.log_admin_action(%L)', 'admin.test'), '42501');
reset role;
select rlt.anon();
set local role anon;
select rlt.expect_error('select count(*) from public.audit_log', '42501');
reset role;
select rlt.logout();

-- (g) A bid (an internal write) does not create a listings.update row.
select rlt.bid(rlt.id('lot'), rlt.id('member'), 2000);
select rlt.check(not exists (select 1 from public.audit_log where action = 'listings.update' and target_id = rlt.id('lot')::text
                              and actor_role = 'system'), '(g) no audit row for the bid write');
select rlt.check((select count(*) from public.audit_log where action = 'listings.update' and target_id = rlt.id('lot')::text) = 1,
                 '(g) only the admin edit is on record');

-- (h) A payment status change by the webhook is audited with actor system.
select public.apply_checkout_session('cs_test_50', null, 'pending', '{"kind":"showroom_deposit"}'::jsonb, 'p50@example.com', 100, 'gbp') is not null;
select public.apply_checkout_session('cs_test_50', 'pi_50', 'paid', '{"kind":"showroom_deposit"}'::jsonb, 'p50@example.com', 100, 'gbp') is not null;
select rlt.check(exists (select 1 from public.audit_log a join public.payments p on a.target_id = p.id::text
                          where p.stripe_session_id = 'cs_test_50' and a.action = 'payments.update' and a.actor_role = 'system'
                            and a.details -> 'new' ->> 'status' = 'paid' and a.details -> 'old' ->> 'status' = 'pending'),
                 '(h) payment status change audited as system');
select rlt.check(not exists (select 1 from public.audit_log a join public.payments p on a.target_id = p.id::text
                              where p.stripe_session_id = 'cs_test_50' and (a.details::text like '%p50@example.com%')),
                 '(h) the buyer email is never stored');

-- (i) Promotion to admin with nobody signed in is audited with actor system.
update public.profiles set role = 'admin' where id = rlt.id('member');
select rlt.check(exists (select 1 from public.audit_log where action = 'profiles.update' and target_id = rlt.id('member')::text
                          and actor_role = 'system' and details -> 'new' ->> 'role' = 'admin'
                          and details -> 'old' ->> 'role' = 'buyer'), '(i) promotion audited as system');
-- A name change alone is not audited.
select rlt.put('profile_rows', to_jsonb((select count(*) from public.audit_log where action = 'profiles.update' and target_id = rlt.id('member')::text)));
update public.profiles set full_name = 'Renamed' where id = rlt.id('member');
select rlt.check((select count(*) from public.audit_log where action = 'profiles.update' and target_id = rlt.id('member')::text)
                   = (rlt.get('profile_rows') #>> '{}')::bigint, 'a name change is not audited');

-- The audit never fails the write it records: with the audit table unwritable, the change still lands.
alter table public.audit_log add constraint rlt_block_audit check (false) not valid;
select rlt.login(rlt.id('admin'), 'aal2');
set local role authenticated;
update public.dealers set company_name = 'Renamed Dealer 50' where id = rlt.id('pending_dealer');
reset role;
select rlt.logout();
select rlt.check((select company_name from public.dealers where id = rlt.id('pending_dealer')) = 'Renamed Dealer 50',
                 'the write succeeds even when the audit insert fails');
alter table public.audit_log drop constraint rlt_block_audit;

rollback;
