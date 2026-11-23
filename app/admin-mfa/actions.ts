'use server';

import { logAdminAction } from '@/lib/audit';
import { adminAccessFor, getSessionContext, mfaNextPath } from '@/lib/auth';
import { sendEmail } from '@/lib/email';
import { mfaFactorAddedEmail } from '@/lib/email-security';

export interface MfaCompleteResult {
  ok: boolean;
  error?: string;
  next?: string;
}

/**
 * Called by the panel straight after Supabase accepted the authenticator code. It
 * only acts when the session really is an admin at aal2 with a fresh code, so it
 * cannot be used to write the log or send the notice without passing the check.
 * `enrolled` is true when the code just verified a newly added factor.
 */
export async function completeMfaVerification(enrolled: boolean, nextPath: string): Promise<MfaCompleteResult> {
  const context = await getSessionContext();
  if ((await adminAccessFor(context)) !== 'allow' || !context) {
    return { ok: false, error: 'The code could not be confirmed. Please enter a new code.' };
  }
  const { supabase, user } = context;

  if (enrolled === true) {
    const { data } = await supabase.auth.mfa.listFactors();
    const verified = (data?.all ?? []).filter((factor) => factor.factor_type === 'totp' && factor.status === 'verified');
    const newest = verified.sort((a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at))[0];
    if (newest) {
      await logAdminAction(supabase, 'admin.mfa_factor_added', { type: 'auth_factor', id: newest.id }, { factors_verified: verified.length });
      const sent = await sendEmail(mfaFactorAddedEmail({ adminEmail: user.email ?? 'unknown address', at: new Date() }));
      if (!sent.ok) console.error(`[admin-mfa] the factor-added notice was not sent: ${sent.error ?? 'unknown error'}`);
    }
  }

  await logAdminAction(supabase, 'admin.mfa_verified', { type: 'auth_user', id: user.id });
  return { ok: true, next: mfaNextPath(nextPath) };
}
