import type { SupabaseClient } from '@supabase/supabase-js';

const ACTION_PATTERN = /^[a-z0-9_.:-]{2,80}$/;

/**
 * Records an admin action that does not itself change a table row (row changes are
 * recorded by the audit_row_change trigger). Goes through log_admin_action(), which
 * refuses anyone who is not an admin with a second factor. Never throws: a failed
 * audit write is logged and the action carries on.
 */
export async function logAdminAction(
  supabase: SupabaseClient,
  action: string,
  target?: { type: string; id: string },
  details?: Record<string, unknown>,
): Promise<void> {
  if (!ACTION_PATTERN.test(action)) {
    console.error(`[audit] refused to log an invalid action name: ${action.slice(0, 80)}`);
    return;
  }
  try {
    const { error } = await supabase.rpc('log_admin_action', {
      p_action: action,
      p_target_type: target?.type?.slice(0, 60) ?? null,
      p_target_id: target?.id?.slice(0, 120) ?? null,
      p_details: details ?? {},
    });
    if (error) console.error(`[audit] ${action} was not recorded: ${error.message}`);
  } catch (error) {
    console.error(`[audit] ${action} was not recorded: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
