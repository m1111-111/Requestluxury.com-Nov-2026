-- ============================================================================
-- Phase 1 database tests: privileges
-- Table, column, sequence and function privileges of anon, authenticated and
-- service_role match the spec (section 2.2).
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

-- Table privileges of the API roles on the Phase 1 tables.
do $$
declare
  v_table text;
  v_priv  text;
  v_role  text;
  v_read  text[] := array['auction_results', 'listing_holds', 'audit_log', 'email_log', 'cron_runs'];
begin
  foreach v_table in array array['auction_results', 'listing_holds', 'stripe_events', 'rate_limits', 'email_log', 'cron_runs', 'audit_log'] loop
    foreach v_role in array array['anon', 'authenticated'] loop
      foreach v_priv in array array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER'] loop
        perform rlt.check(
          has_table_privilege(v_role, 'public.' || v_table, v_priv)
            = (v_role = 'authenticated' and v_priv = 'SELECT' and v_table = any (v_read)),
          format('%s %s on %s', v_role, v_priv, v_table));
      end loop;
    end loop;
  end loop;
  -- The service role can append to the audit log but never change it.
  perform rlt.check(has_table_privilege('service_role', 'public.audit_log', 'SELECT')
                    and has_table_privilege('service_role', 'public.audit_log', 'INSERT'), 'service_role reads and appends audit_log');
  perform rlt.check(not has_table_privilege('service_role', 'public.audit_log', 'UPDATE')
                    and not has_table_privilege('service_role', 'public.audit_log', 'DELETE')
                    and not has_table_privilege('service_role', 'public.audit_log', 'TRUNCATE'), 'service_role cannot change audit_log');
  foreach v_table in array array['auction_results', 'listing_holds', 'stripe_events', 'rate_limits', 'email_log', 'cron_runs'] loop
    perform rlt.check(has_table_privilege('service_role', 'public.' || v_table, 'SELECT, INSERT, UPDATE, DELETE'),
                      'service_role has full access to ' || v_table);
  end loop;
  -- Row Level Security is on for every table.
  perform rlt.check(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
                                 where n.nspname = 'public' and c.relkind = 'r' and not c.relrowsecurity),
                    'RLS enabled on every public table');
  -- Lockdown: no direct visitor writes, no bid deletion through the API.
  perform rlt.check(not has_table_privilege('anon', 'public.leads', 'INSERT') and not has_table_privilege('authenticated', 'public.leads', 'INSERT')
                    and not has_any_column_privilege('anon', 'public.leads', 'INSERT')
                    and not has_any_column_privilege('authenticated', 'public.leads', 'INSERT'), 'no direct lead inserts');
  perform rlt.check(not has_any_column_privilege('anon', 'public.sponsor_events', 'INSERT')
                    and not has_any_column_privilege('authenticated', 'public.sponsor_events', 'INSERT'), 'no direct sponsor event inserts');
  perform rlt.check(not exists (select 1 from pg_policies where schemaname = 'public'
                                 and policyname in ('leads_public_insert', 'sponsor_events_public_insert')), 'public insert policies removed');
  perform rlt.check(not has_table_privilege('authenticated', 'public.auction_bids', 'DELETE'), 'bids cannot be deleted through the API');
  perform rlt.check(not has_sequence_privilege('anon', 'public.invoice_number_seq', 'USAGE')
                    and not has_sequence_privilege('authenticated', 'public.invoice_number_seq', 'USAGE'), 'invoice numbers only from the database');
  perform rlt.check(has_column_privilege('anon', 'public.listings', 'hold_period_days', 'SELECT')
                    and has_column_privilege('anon', 'public.listings', 'auction_closed_at', 'SELECT'), 'new listing columns are public');
  perform rlt.check(not has_column_privilege('anon', 'public.listings', 'reserve_price_usd', 'SELECT')
                    and not has_column_privilege('anon', 'public.listings', 'admin_notes', 'SELECT'), 'private listing columns stay private');
end;
$$;

-- Function execute rights (section 2.2 of the spec).
create temporary table rlt_fn (sig text, a boolean, u boolean, s boolean) on commit drop;
insert into rlt_fn values
  ('public.request_aal()',                                       true,  true,  true),
  ('public.is_admin()',                                          true,  true,  true),
  ('public.auction_state(uuid)',                                 true,  true,  true),
  ('public.listing_availability(uuid)',                          true,  true,  true),
  ('public.health_check()',                                      true,  true,  true),
  ('public.app_schema_version()',                                true,  true,  true),
  ('public.app_lockdown_applied()',                              true,  true,  true),
  ('public.create_lead(text, text, text, text, text, uuid, jsonb)', false, true, true),
  ('public.unlock_deal_room(uuid, text, text, text)',            false, true,  true),
  ('public.submit_dealer_application(jsonb, jsonb)',             false, true,  true),
  ('public.my_bids()',                                           false, true,  true),
  ('public.my_invoice(text)',                                    false, true,  true),
  ('public.admin_set_auction_result_status(uuid, text, text)',   false, true,  true),
  ('public.log_admin_action(text, text, text, jsonb)',           false, true,  true),
  ('public.admin_overview()',                                    false, true,  true),
  ('public.admin_money_attention()',                             false, true,  true),
  ('public.close_auction(uuid, numeric, numeric, integer)',      false, false, true),
  ('public.close_due_auctions(numeric, numeric, integer, integer)', false, false, true),
  ('public.pending_auction_notifications(integer)',              false, false, true),
  ('public.backfill_auction_results(timestamp with time zone)',  false, false, true),
  ('public.reserve_listing(uuid, text, text, uuid, integer)',    false, false, true),
  ('public.attach_hold_session(uuid, text, timestamp with time zone)', false, false, true),
  ('public.release_listing_hold(uuid)',                          false, false, true),
  ('public.release_expired_holds()',                             false, false, true),
  ('public.payment_status_allowed(text, text)',                  false, false, true),
  ('public.apply_checkout_session(text, text, text, jsonb, text, numeric, text)', false, false, true),
  ('public.stripe_event_begin(text, text)',                      false, false, true),
  ('public.stripe_event_finish(text, boolean, text)',            false, false, true),
  ('public.claim_notification(text, uuid)',                      false, false, true),
  ('public.release_notification(text, uuid)',                    false, false, true),
  ('public.rate_limit_hit(text, integer, integer)',              false, false, true),
  ('public.cron_try_begin(text, integer)',                       false, false, true),
  ('public.cron_finish(bigint, boolean, jsonb)',                 false, false, true),
  ('public.prune_operational_data()',                            false, false, true),
  ('public.auction_result_json(public.auction_results, boolean)', false, false, false),
  ('public.auction_close_args_check(numeric, numeric, integer)', false, false, false),
  ('public.auction_close_locked(public.listings, numeric, numeric, integer, boolean)', false, false, false),
  ('public.audit_row_change()',                                  false, false, false),
  ('public.payments_status_guard()',                             false, false, false);
do $$
declare
  f record;
begin
  for f in select * from rlt_fn loop
    perform rlt.check(has_function_privilege('anon', f.sig, 'EXECUTE') = f.a, 'anon execute ' || f.sig);
    perform rlt.check(has_function_privilege('authenticated', f.sig, 'EXECUTE') = f.u, 'authenticated execute ' || f.sig);
    perform rlt.check(has_function_privilege('service_role', f.sig, 'EXECUTE') = f.s, 'service_role execute ' || f.sig);
  end loop;
  -- Every security-definer function in public pins its search_path.
  perform rlt.check(not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.prosecdef
       and not exists (select 1 from unnest(coalesce(p.proconfig, '{}')) c where c like 'search_path=%')),
    'every security-definer function sets search_path');
end;
$$;

-- The public listing columns can be read by visitors and members (the LISTING_COLUMNS contract).
create temporary table rlt_cols on commit drop as
select string_agg(quote_ident(column_name), ', ' order by column_name) as cols
  from information_schema.column_privileges
 where table_schema = 'public' and table_name = 'listings' and grantee = 'anon' and privilege_type = 'SELECT';
grant select on rlt_cols to anon, authenticated;
select rlt.check((select cols like '%hold_period_days%' and cols like '%auction_closed_at%' and cols not like '%reserve_price_usd%' from rlt_cols),
                 'anon column grant includes the new columns: ' || (select cols from rlt_cols));
do $$
begin
  perform rlt.put('cols_sql', to_jsonb(format('select %s from public.listings limit 5', (select cols from rlt_cols))));
end;
$$;
select rlt.anon();
set local role anon;
do $$
begin
  execute rlt.get('cols_sql') #>> '{}';
end;
$$;
reset role;
select rlt.login(gen_random_uuid());
set local role authenticated;
do $$
begin
  execute rlt.get('cols_sql') #>> '{}';
end;
$$;
reset role;
select rlt.logout();

rollback;
