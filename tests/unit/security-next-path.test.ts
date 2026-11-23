import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => null) }));

import { safeNextPath } from '@/lib/auth';

const FALLBACK = '/account';

describe('safeNextPath', () => {
  it.each([
    '/\t/evil.com',
    '/\n/evil.com',
    '/\r/evil.com',
    ' /x',
    '//evil.com',
    '/\\evil.com',
    '\\\\evil.com',
    'https://evil.com',
    'javascript:alert(1)',
    '/api/health',
    '/api',
    '/auth/callback?next=//evil.com',
    '/x\u0000y',
    '/x\u007Fy',
    '/x y',
    '/' + 'a'.repeat(600),
    '',
  ])('falls back for %j', (value) => {
    expect(safeNextPath(value)).toBe(FALLBACK);
  });

  it('falls back for null and undefined', () => {
    expect(safeNextPath(null)).toBe(FALLBACK);
    expect(safeNextPath(undefined)).toBe(FALLBACK);
  });

  it('uses the given fallback', () => {
    expect(safeNextPath('//evil.com', '/admin')).toBe('/admin');
  });

  it.each([
    ['/account', '/account'],
    ['/listing/abc?x=1#top', '/listing/abc?x=1#top'],
    ['/admin', '/admin'],
    ['/admin-mfa?next=%2Fadmin', '/admin-mfa?next=%2Fadmin'],
  ])('accepts %j', (value, expected) => {
    expect(safeNextPath(value)).toBe(expected);
  });

  it('keeps an encoded double slash as a same-site path', () => {
    const result = safeNextPath('/%2F%2Fevil.com');
    expect(result).toBe('/%2F%2Fevil.com');
    expect(new URL(result, 'https://www.example.com').origin).toBe('https://www.example.com');
  });
});
