/**
 * Pure admin access rules, shared by middleware.ts (edge) and lib/auth.ts (server).
 * No framework imports here, so the middleware bundle stays small and the rules are
 * easy to test.
 */

export type AdminAccess = 'sign-in' | 'deny' | 'mfa' | 'allow';

/** An admin re-enters an authenticator code after this long, even within one session. */
export const MFA_MAX_AGE_SECONDS = 12 * 60 * 60;

/** Allowance for a small clock difference between the auth server and this server. */
const CLOCK_SKEW_SECONDS = 5 * 60;

export interface AdminAccessInput {
  signedIn: boolean;
  role: string | null;
  aal: 'aal1' | 'aal2' | null;
  /** Unix seconds of the last authenticator (TOTP) proof in this session, or null. */
  totpVerifiedAt: number | null;
  nowSeconds: number;
}

/**
 * no user → sign-in; not an admin → deny (sign-in with reason=admin); admin without a
 * fresh authenticator proof → mfa; otherwise allow.
 */
export function adminAccessDecision(input: AdminAccessInput): AdminAccess {
  if (!input.signedIn) return 'sign-in';
  if (input.role !== 'admin') return 'deny';
  if (input.aal !== 'aal2') return 'mfa';
  const at = input.totpVerifiedAt;
  if (at === null || !Number.isFinite(at)) return 'mfa';
  if (at > input.nowSeconds + CLOCK_SKEW_SECONDS) return 'mfa';
  if (input.nowSeconds - at > MFA_MAX_AGE_SECONDS) return 'mfa';
  return 'allow';
}

/** Normalises Supabase's currentLevel to the two levels the site understands. */
export function normaliseAal(level: unknown): 'aal1' | 'aal2' | null {
  return level === 'aal1' || level === 'aal2' ? level : null;
}

/**
 * Latest TOTP proof time from the session's authentication methods (the JWT `amr`
 * claim). Supabase reports it as `totp` (older releases as `mfa/totp`); entries in
 * the plain string format carry no time and are ignored.
 */
export function totpVerifiedAtFrom(methods: unknown): number | null {
  if (!Array.isArray(methods)) return null;
  let latest: number | null = null;
  for (const entry of methods) {
    if (!entry || typeof entry !== 'object') continue;
    const { method, timestamp } = entry as { method?: unknown; timestamp?: unknown };
    if (method !== 'totp' && method !== 'mfa/totp') continue;
    if (typeof timestamp !== 'number' || !Number.isFinite(timestamp)) continue;
    if (latest === null || timestamp > latest) latest = timestamp;
  }
  return latest;
}

export type MfaPanelMode = 'enrol' | 'verify';

interface FactorLike {
  id: string;
  factor_type: string;
  status: string;
}

/**
 * What the /admin-mfa page offers: enrolment only while the account has no verified
 * authenticator; once one exists, only a challenge against that factor.
 */
export function mfaPanelMode(factors: readonly FactorLike[] | null | undefined): { mode: MfaPanelMode; factorId: string | null } {
  const verified = (factors ?? []).find((factor) => factor.factor_type === 'totp' && factor.status === 'verified');
  return verified ? { mode: 'verify', factorId: verified.id } : { mode: 'enrol', factorId: null };
}

/** Where /admin-mfa sends an admin who still needs a fresh authenticator code. */
export function mfaPath(nextPath: string): string {
  return `/admin-mfa?next=${encodeURIComponent(nextPath)}`;
}
