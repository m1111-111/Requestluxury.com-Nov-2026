import { beforeEach, describe, expect, it, vi } from 'vitest';

const state = {
  access: 'allow' as 'allow' | 'mfa' | 'deny' | 'sign-in',
  context: null as null | { supabase: unknown; user: { id: string; email: string }; profile: { role: string } },
};
const sendEmail = vi.fn<(message: unknown) => Promise<{ ok: boolean; delivered: boolean }>>(async () => ({ ok: true, delivered: false }));

vi.mock('@/lib/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/auth')>();
  return {
    ...actual,
    getSessionContext: vi.fn(async () => state.context),
    adminAccessFor: vi.fn(async () => state.access),
  };
});
vi.mock('@/lib/email', () => ({
  sendEmail: (message: unknown) => sendEmail(message),
  adminEmail: () => process.env.ADMIN_EMAIL || 'concierge@requestluxury.com',
}));
vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => null) }));

import { completeMfaVerification } from '@/app/admin-mfa/actions';
import { logAdminAction } from '@/lib/audit';
import { mfaNextPath } from '@/lib/auth';
import { mfaFactorAddedEmail, securityRecipients } from '@/lib/email-security';

function fakeSupabase(factors: Array<{ id: string; factor_type: string; status: string; updated_at: string }> = []) {
  return {
    rpc: vi.fn(async () => ({ data: null, error: null })),
    auth: { mfa: { listFactors: vi.fn(async () => ({ data: { all: factors }, error: null })) } },
  };
}

beforeEach(() => {
  sendEmail.mockClear();
  state.access = 'allow';
  state.context = null;
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

describe('logAdminAction', () => {
  it('calls log_admin_action with the action, target and details', async () => {
    const supabase = fakeSupabase();
    await logAdminAction(supabase as never, 'admin.mfa_verified', { type: 'auth_user', id: 'u1' }, { a: 1 });
    expect(supabase.rpc).toHaveBeenCalledWith('log_admin_action', {
      p_action: 'admin.mfa_verified',
      p_target_type: 'auth_user',
      p_target_id: 'u1',
      p_details: { a: 1 },
    });
  });

  it('never throws, whether the RPC errors or the call itself fails', async () => {
    const erroring = { rpc: vi.fn(async () => ({ data: null, error: { message: 'permission denied' } })) };
    await expect(logAdminAction(erroring as never, 'admin.test')).resolves.toBeUndefined();
    const throwing = {
      rpc: vi.fn(async () => {
        throw new Error('fetch failed');
      }),
    };
    await expect(logAdminAction(throwing as never, 'admin.test')).resolves.toBeUndefined();
  });

  it('does not send an action name the database would refuse', async () => {
    const supabase = fakeSupabase();
    await logAdminAction(supabase as never, 'Admin Did Something!');
    expect(supabase.rpc).not.toHaveBeenCalled();
  });
});

describe('mfaFactorAddedEmail', () => {
  it('uses the mfa_factor_added template and goes to the admin and concierge addresses', () => {
    const message = mfaFactorAddedEmail({ adminEmail: 'admin@example.com', at: new Date('2026-11-23T14:05:00Z') });
    expect((message as { template?: string }).template).toBe('mfa_factor_added');
    expect(message.to).toEqual(securityRecipients());
    expect(message.text).toContain('admin@example.com');
    expect(message.text).toContain('23 November 2026');
    expect(message.html).not.toContain('<script');
  });
});

describe('mfaNextPath', () => {
  it('never sends the admin back to /admin-mfa and keeps other safe paths', () => {
    expect(mfaNextPath('/admin-mfa?next=%2Fadmin')).toBe('/admin');
    expect(mfaNextPath('/admin-mfa')).toBe('/admin');
    expect(mfaNextPath('//evil.com')).toBe('/admin');
    expect(mfaNextPath(undefined)).toBe('/admin');
    expect(mfaNextPath('/admin/leads')).toBe('/admin/leads');
  });
});

describe('completeMfaVerification', () => {
  it('does nothing unless the session passes the admin check', async () => {
    const supabase = fakeSupabase([{ id: 'f1', factor_type: 'totp', status: 'verified', updated_at: '2026-11-23T10:00:00Z' }]);
    state.context = { supabase, user: { id: 'u1', email: 'admin@example.com' }, profile: { role: 'admin' } };
    for (const access of ['mfa', 'deny', 'sign-in'] as const) {
      state.access = access;
      const result = await completeMfaVerification(true, '/admin');
      expect(result.ok).toBe(false);
    }
    expect(supabase.rpc).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('logs the verification and returns a safe next path', async () => {
    const supabase = fakeSupabase();
    state.context = { supabase, user: { id: 'u1', email: 'admin@example.com' }, profile: { role: 'admin' } };
    const result = await completeMfaVerification(false, '/admin/leads');
    expect(result).toEqual({ ok: true, next: '/admin/leads' });
    expect(supabase.rpc).toHaveBeenCalledTimes(1);
    expect(supabase.rpc).toHaveBeenCalledWith('log_admin_action', expect.objectContaining({ p_action: 'admin.mfa_verified' }));
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('after a first enrolment, logs the new factor and emails the notice once', async () => {
    const supabase = fakeSupabase([{ id: 'f1', factor_type: 'totp', status: 'verified', updated_at: '2026-11-23T10:00:00Z' }]);
    state.context = { supabase, user: { id: 'u1', email: 'admin@example.com' }, profile: { role: 'admin' } };
    const result = await completeMfaVerification(true, '//evil.com');
    expect(result).toEqual({ ok: true, next: '/admin' });
    const actions = supabase.rpc.mock.calls.map((call) => (call as unknown as [string, { p_action: string }])[1].p_action);
    expect(actions).toEqual(['admin.mfa_factor_added', 'admin.mfa_verified']);
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((sendEmail.mock.calls[0][0] as { template?: string }).template).toBe('mfa_factor_added');
  });

  it('sends no notice when no verified factor is found', async () => {
    const supabase = fakeSupabase([{ id: 'f1', factor_type: 'totp', status: 'unverified', updated_at: '2026-11-23T10:00:00Z' }]);
    state.context = { supabase, user: { id: 'u1', email: 'admin@example.com' }, profile: { role: 'admin' } };
    await completeMfaVerification(true, '/admin');
    expect(sendEmail).not.toHaveBeenCalled();
  });
});
