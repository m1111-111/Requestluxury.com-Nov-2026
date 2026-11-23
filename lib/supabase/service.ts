import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_URL } from './env';

/**
 * Service-role client. Server only: it bypasses Row Level Security. Used by the Stripe
 * webhook, checkout and Connect onboarding, the auction-close cron and lazy close, the
 * database rate limits, sponsor event counting, email_log writes, and (through
 * getWriteClient) visitors' form writes. Public routes may use it only as
 * docs/PHASE1_SPEC.md section 0, rule 6 allows. Returns null when
 * SUPABASE_SERVICE_ROLE_KEY is not set.
 */
export function getServiceClient(): SupabaseClient | null {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!SUPABASE_URL || !key) return null;
  return createClient(SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}
