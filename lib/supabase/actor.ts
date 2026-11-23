import type { SupabaseClient } from '@supabase/supabase-js';
import { createServerSupabase } from './server';
import { getServiceClient } from './service';

/**
 * Client for the public write functions (create_lead, unlock_deal_room,
 * submit_dealer_application). A signed-in member writes as themselves, so the
 * database applies its per-member limits; an anonymous visitor writes through the
 * service client, because the anon key may no longer call these functions.
 * Server only. Null when neither is available.
 */
export async function getWriteClient(): Promise<{ client: SupabaseClient; userId: string | null } | null> {
  const session = await createServerSupabase();
  if (session) {
    try {
      const {
        data: { user },
      } = await session.auth.getUser();
      if (user) return { client: session, userId: user.id };
    } catch {
      // No usable session: treat the visitor as anonymous.
    }
  }
  const service = getServiceClient();
  return service ? { client: service, userId: null } : null;
}
