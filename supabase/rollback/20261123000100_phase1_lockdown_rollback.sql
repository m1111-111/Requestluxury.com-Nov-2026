-- ============================================================================
-- REQUESTLUXURY.COM - ROLLBACK OF 20261123000100_phase1_lockdown.sql
-- ----------------------------------------------------------------------------
-- Use only to go back to the original site (commit ac000cd) after the lockdown
-- migration was applied: run this file, then redeploy ac000cd.
-- It restores exactly what ac000cd had: the two public insert policies, the
-- anonymous insert grants on leads and sponsor_events, anonymous execute on
-- the three public RPCs, and the role-only is_admin().
-- The additive migration (20261123000000) stays: the old code does not use it.
-- This file is NOT in supabase/migrations, so it is never applied by accident.
-- Idempotent. Apply with psql --single-transaction -v ON_ERROR_STOP=1 -f <file>.
-- ============================================================================

drop policy if exists leads_public_insert on public.leads;
create policy leads_public_insert on public.leads
  for insert to anon, authenticated
  with check (true);

drop policy if exists sponsor_events_public_insert on public.sponsor_events;
create policy sponsor_events_public_insert on public.sponsor_events
  for insert to anon, authenticated
  with check (exists (select 1 from public.sponsors s where s.id = sponsor_id and s.is_active));

grant insert (lead_type, listing_id, buyer_name, buyer_email, buyer_phone, message, metadata)
  on table public.leads to anon, authenticated;
grant insert (sponsor_id, event_type, country, vertical, path) on table public.sponsor_events to anon, authenticated;

grant execute on function public.create_lead(text, text, text, text, text, uuid, jsonb) to anon, authenticated, service_role;
grant execute on function public.unlock_deal_room(uuid, text, text, text)  to anon, authenticated, service_role;
grant execute on function public.submit_dealer_application(jsonb, jsonb)   to anon, authenticated, service_role;

create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = (select auth.uid()) and p.role = 'admin'
  );
$$;

create or replace function public.app_lockdown_applied()
returns boolean language sql immutable set search_path = '' as $$
  select false;
$$;

notify pgrst, 'reload schema';
