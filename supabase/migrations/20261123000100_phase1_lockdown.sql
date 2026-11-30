-- ============================================================================
-- REQUESTLUXURY.COM - PHASE 1 MIGRATION 20261123000100 (LOCKDOWN)
-- ----------------------------------------------------------------------------
-- Apply ONLY after the Phase 1 code is live and the account owner has
-- enrolled the first admin MFA factor (docs/PHASE1_SPEC.md section 0.1).
--
-- 1. Visitors can no longer write to leads or sponsor_events directly, nor
--    call create_lead, unlock_deal_room or submit_dealer_application with the
--    public anon key. The site's own server routes do that, with rate limits.
-- 2. is_admin() requires a multi-factor session (aal2) with an authenticator-app
--    proof no older than 12 hours, the same rule as the /admin pages.
--
-- This breaks the original site's anonymous forms, sponsor counting and (until
-- MFA is set up) its admin area, by design.
-- Undo: supabase/rollback/20261123000100_phase1_lockdown_rollback.sql
-- Idempotent. No begin/commit: apply with psql --single-transaction.
-- ============================================================================

drop policy if exists leads_public_insert on public.leads;
drop policy if exists sponsor_events_public_insert on public.sponsor_events;

revoke insert on table public.leads, public.sponsor_events from anon, authenticated;

revoke execute on function public.create_lead(text, text, text, text, text, uuid, jsonb) from anon;
revoke execute on function public.unlock_deal_room(uuid, text, text, text)  from anon;
revoke execute on function public.submit_dealer_application(jsonb, jsonb)   from anon;

-- Admin rights need the admin role AND a session verified with a second factor.
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  -- The same rule as adminAccessDecision in lib/admin-access.ts: an authenticator-app (TOTP)
  -- proof no older than 12 hours (and no more than 5 minutes in the future, for clock skew).
  select coalesce(public.request_aal() = 'aal2', false)
     and exists (
       select 1
         from jsonb_array_elements(coalesce(
                case when jsonb_typeof(nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr') = 'array'
                     then nullif(current_setting('request.jwt.claims', true), '')::jsonb -> 'amr' end,
                '[]'::jsonb)) as a
        where a ->> 'method' = 'totp'
          and (a ->> 'timestamp') ~ '^[0-9]{1,12}$'
          and to_timestamp((a ->> 'timestamp')::bigint) between now() - interval '12 hours' and now() + interval '5 minutes'
     )
     and exists (
       select 1 from public.profiles p
       where p.id = (select auth.uid()) and p.role = 'admin'
     );
$$;

create or replace function public.app_lockdown_applied()
returns boolean language sql immutable set search_path = '' as $$
  select true;
$$;

notify pgrst, 'reload schema';
