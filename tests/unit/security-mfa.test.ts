import { describe, expect, it } from 'vitest';
import {
  MFA_MAX_AGE_SECONDS,
  adminAccessDecision,
  mfaPanelMode,
  mfaPath,
  normaliseAal,
  totpVerifiedAtFrom,
  type AdminAccessInput,
} from '@/lib/admin-access';

const NOW = 1_800_000_000;

function input(overrides: Partial<AdminAccessInput>): AdminAccessInput {
  return { signedIn: true, role: 'admin', aal: 'aal2', totpVerifiedAt: NOW - 60, nowSeconds: NOW, ...overrides };
}

describe('adminAccessDecision', () => {
  it('sends a visitor who is not signed in to sign-in, whatever else is set', () => {
    expect(adminAccessDecision(input({ signedIn: false }))).toBe('sign-in');
    expect(adminAccessDecision(input({ signedIn: false, role: null, aal: null, totpVerifiedAt: null }))).toBe('sign-in');
  });

  it.each(['buyer', 'dealer', null, '', 'ADMIN'])('denies a member whose role is %j, even at aal2', (role) => {
    expect(adminAccessDecision(input({ role }))).toBe('deny');
    expect(adminAccessDecision(input({ role, aal: 'aal1' }))).toBe('deny');
  });

  it('asks an admin at aal1 or with no level for the authenticator code', () => {
    expect(adminAccessDecision(input({ aal: 'aal1' }))).toBe('mfa');
    expect(adminAccessDecision(input({ aal: null }))).toBe('mfa');
    expect(adminAccessDecision(input({ aal: 'aal1', totpVerifiedAt: NOW }))).toBe('mfa');
  });

  it('asks an admin at aal2 with no TOTP proof time for the code', () => {
    expect(adminAccessDecision(input({ totpVerifiedAt: null }))).toBe('mfa');
    expect(adminAccessDecision(input({ totpVerifiedAt: Number.NaN }))).toBe('mfa');
  });

  it('allows an admin at aal2 with a fresh TOTP proof', () => {
    expect(adminAccessDecision(input({}))).toBe('allow');
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW }))).toBe('allow');
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW - MFA_MAX_AGE_SECONDS }))).toBe('allow');
  });

  it('asks again once the TOTP proof is older than 12 hours', () => {
    expect(MFA_MAX_AGE_SECONDS).toBe(12 * 60 * 60);
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW - MFA_MAX_AGE_SECONDS - 1 }))).toBe('mfa');
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW - 3 * 24 * 60 * 60 }))).toBe('mfa');
  });

  it('refuses a proof time far in the future', () => {
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW + 60 }))).toBe('allow');
    expect(adminAccessDecision(input({ totpVerifiedAt: NOW + 24 * 60 * 60 }))).toBe('mfa');
  });

  it('is re-exported from lib/auth with the same rules', async () => {
    const auth = await import('@/lib/auth');
    expect(auth.adminAccessDecision).toBe(adminAccessDecision);
    expect(auth.MFA_MAX_AGE_SECONDS).toBe(MFA_MAX_AGE_SECONDS);
  });
});

describe('assurance helpers', () => {
  it('normaliseAal keeps only aal1 and aal2', () => {
    expect(normaliseAal('aal1')).toBe('aal1');
    expect(normaliseAal('aal2')).toBe('aal2');
    expect(normaliseAal('aal3')).toBeNull();
    expect(normaliseAal(undefined)).toBeNull();
    expect(normaliseAal(null)).toBeNull();
  });

  it('totpVerifiedAtFrom takes the latest TOTP entry and ignores other methods', () => {
    expect(
      totpVerifiedAtFrom([
        { method: 'password', timestamp: NOW },
        { method: 'totp', timestamp: NOW - 500 },
        { method: 'totp', timestamp: NOW - 100 },
      ]),
    ).toBe(NOW - 100);
    expect(totpVerifiedAtFrom([{ method: 'mfa/totp', timestamp: NOW - 5 }])).toBe(NOW - 5);
    expect(totpVerifiedAtFrom([{ method: 'password', timestamp: NOW }])).toBeNull();
    expect(totpVerifiedAtFrom(['password', 'totp'])).toBeNull();
    expect(totpVerifiedAtFrom([{ method: 'totp', timestamp: 'soon' }])).toBeNull();
    expect(totpVerifiedAtFrom(undefined)).toBeNull();
  });

  it('mfaPath encodes the destination', () => {
    expect(mfaPath('/admin/leads?status=new')).toBe('/admin-mfa?next=%2Fadmin%2Fleads%3Fstatus%3Dnew');
  });
});

describe('mfaPanelMode (what /admin-mfa offers)', () => {
  it('offers enrolment when there are no factors', () => {
    expect(mfaPanelMode([])).toEqual({ mode: 'enrol', factorId: null });
    expect(mfaPanelMode(null)).toEqual({ mode: 'enrol', factorId: null });
    expect(mfaPanelMode(undefined)).toEqual({ mode: 'enrol', factorId: null });
  });

  it('offers enrolment when the only factors are unverified', () => {
    expect(mfaPanelMode([{ id: 'f1', factor_type: 'totp', status: 'unverified' }])).toEqual({ mode: 'enrol', factorId: null });
  });

  it('never offers enrolment once a verified TOTP factor exists', () => {
    expect(
      mfaPanelMode([
        { id: 'f1', factor_type: 'totp', status: 'unverified' },
        { id: 'f2', factor_type: 'totp', status: 'verified' },
      ]),
    ).toEqual({ mode: 'verify', factorId: 'f2' });
  });

  it('ignores verified factors of another type', () => {
    expect(mfaPanelMode([{ id: 'p1', factor_type: 'phone', status: 'verified' }])).toEqual({ mode: 'enrol', factorId: null });
  });
});
