import { redirect } from 'next/navigation';
import type { SupabaseClient, User } from '@supabase/supabase-js';
import type { Profile } from '@/types';
import { createServerSupabase } from './supabase/server';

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

/** Second line of defence behind middleware.ts for every /admin page and action. */
export async function requireAdmin(nextPath = '/admin'): Promise<SessionContext> {
  const context = await getSessionContext();
  if (!context) redirect(`/sign-in?next=${encodeURIComponent(nextPath)}&reason=auth`);
  if (context.profile?.role !== 'admin') redirect(`/sign-in?next=${encodeURIComponent(nextPath)}&reason=admin`);
  return context;
}

const NEXT_PATH_BASE = 'https://rl.invalid';

/**
 * Only same-site relative paths are accepted as a post-sign-in destination.
 * Browsers drop tabs and line breaks inside URLs ("/\t/evil.com" becomes
 * "//evil.com"), so any control character or whitespace is refused outright, and
 * the result is re-checked by parsing it against a fixed origin.
 */
export function safeNextPath(value: string | null | undefined, fallback = '/account'): string {
  if (typeof value !== 'string' || value === '' || value.length > 512) return fallback;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000- \u007F]/.test(value) || value.includes('\\')) return fallback;
  if (!value.startsWith('/') || value.startsWith('//')) return fallback;
  let url: URL;
  try {
    url = new URL(value, NEXT_PATH_BASE);
  } catch {
    return fallback;
  }
  if (url.origin !== NEXT_PATH_BASE) return fallback;
  const path = url.pathname;
  if (path === '/api' || path.startsWith('/api/') || path === '/auth' || path.startsWith('/auth/')) return fallback;
  return url.pathname + url.search + url.hash;
}
