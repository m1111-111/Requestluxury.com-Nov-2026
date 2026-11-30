import { redirect } from 'next/navigation';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Profile } from '@/types';
import { adminAccessDecision, mfaPath, normaliseAal, totpVerifiedAtFrom, type AdminAccess } from './admin-access';
import { createServerSupabase } from './supabase/server';

export { MFA_MAX_AGE_SECONDS, adminAccessDecision, type AdminAccess } from './admin-access';

export interface SessionContext {
  supabase: SupabaseClient;
  user: User;
  profile: Profile | null;
}

/** The signed-in member, or null. Always verified against Supabase Auth. */
export async function getSessionContext(): Promise<SessionContext | null> {
  const supabase = await createServerSupabase();
  if (!supabase) return null;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return null;
  const { data: profile } = await supabase
    .from('profiles')
    .select('id,email,full_name,role,is_verified_buyer,created_at')
    .eq('id', user.id)
    .maybeSingle();
  return { supabase, user, profile: (profile as Profile | null) ?? null };
}

export async function requireUser(nextPath: string): Promise<SessionContext> {
  const context = await getSessionContext();
  if (!context) redirect(`/sign-in?next=${encodeURIComponent(nextPath)}&reason=auth`);
  return context;
}

/**
 * Assurance level of the current session and the time of its last authenticator
 * (TOTP) proof. Call it after getUser(), which has verified the session's token.
 */
export async function getAssuranceLevel(supabase: SupabaseClient): Promise<{ aal: 'aal1' | 'aal2' | null; totpVerifiedAt: number | null }> {
  try {
    const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
    if (error || !data) return { aal: null, totpVerifiedAt: null };
    return { aal: normaliseAal(data.currentLevel), totpVerifiedAt: totpVerifiedAtFrom(data.currentAuthenticationMethods) };
  } catch {
    return { aal: null, totpVerifiedAt: null };
  }
}

/** The admin access decision for a signed-in member (or for nobody). */
export async function adminAccessFor(context: SessionContext | null): Promise<AdminAccess> {
  if (!context) return 'sign-in';
  const assurance = context.profile?.role === 'admin' ? await getAssuranceLevel(context.supabase) : { aal: null, totpVerifiedAt: null };
  return adminAccessDecision({
    signedIn: true,
    role: context.profile?.role ?? null,
    aal: assurance.aal,
    totpVerifiedAt: assurance.totpVerifiedAt,
    nowSeconds: Math.floor(Date.now() / 1000),
  });
}

/** For server actions: the admin's context, or null unless the admin has passed two-step verification. */
export async function getAdminContext(): Promise<SessionContext | null> {
  const context = await getSessionContext();
  return (await adminAccessFor(context)) === 'allow' ? context : null;
}

/**
 * Second line of defence behind middleware.ts for every /admin page and action:
 * role admin, an aal2 session and an authenticator code from the last 12 hours.
 */
export async function requireAdmin(nextPath = '/admin'): Promise<SessionContext> {
  const context = await getSessionContext();
  const access = await adminAccessFor(context);
  if (access === 'sign-in' || !context) redirect(`/sign-in?next=${encodeURIComponent(nextPath)}&reason=auth`);
  if (access === 'deny') redirect(`/sign-in?next=${encodeURIComponent(nextPath)}&reason=admin`);
  if (access === 'mfa') redirect(mfaPath(nextPath));
  return context;
}

/** Role admin at any assurance level. Only for /admin-mfa, where the second factor is set up or checked. */
export async function requireAdminRole(nextPath = '/admin'): Promise<SessionContext> {
  const target = `/admin-mfa?next=${encodeURIComponent(nextPath)}`;
  const context = await getSessionContext();
  if (!context) redirect(`/sign-in?next=${encodeURIComponent(target)}&reason=auth`);
  if (context.profile?.role !== 'admin') redirect(`/sign-in?next=${encodeURIComponent(target)}&reason=admin`);
  return context;
}

const NEXT_PATH_BASE = 'https://rl.invalid';

/**
 * Only same-site relative paths are accepted as a post-sign-in destination.
 * Browsers drop tabs and line breaks inside URLs ("/\t/evil.com" becomes
 * "//evil.com"), so any control character or whitespace is refused outright, and
 * the result is re-checked by parsing it against a fixed origin. Dot segments
 * ("/.//evil.com" normalises to "//evil.com") are refused too, and the normalised
 * result must still be a single-slash path.
 */
export function safeNextPath(value: string | null | undefined, fallback = '/account'): string {
  if (typeof value !== 'string' || value === '' || value.length > 512) return fallback;
  if (/[\u0000- \u007F]/.test(value) || value.includes('\\')) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  const rawPath = value.split(/[?#]/, 1)[0];
  if (/(^|\/)(\.|%2e){1,2}(\/|$)/i.test(rawPath)) return fallback;
  let url: URL;
  try {
    url = new URL(value, NEXT_PATH_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== NEXT_PATH_BASE) return fallback;
  const path = url.pathname;
  if (path.startsWith('//') || path.startsWith('/\\')) return fallback;
  if (path === '/api' || path.startsWith('/api/') || path === '/auth' || path.startsWith('/auth/')) return fallback;
  const out = url.pathname + url.search + url.hash;
  return out.startsWith('//') || out.startsWith('/\\') ? fallback : out;
}

/** Where /admin-mfa sends an admin once verified: a safe path, never back to /admin-mfa itself. */
export function mfaNextPath(value: string | null | undefined): string {
  const path = safeNextPath(value, '/admin');
  return path === '/admin-mfa' || path.startsWith('/admin-mfa?') || path.startsWith('/admin-mfa/') || path.startsWith('/admin-mfa#') ? '/admin' : path;
}
