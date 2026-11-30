import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ redirect: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createServerSupabase: vi.fn(async () => null) }));

import { mfaNextPath, safeNextPath } from '@/lib/auth';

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
  // Dot segments: new URL() turns "/.//evil.com" into "//evil.com", which a browser reads as another site.
  it.each([
    '/.//evil.com',
    '/..//evil.com',
    '/a/..//evil.com',
    '/%2e//evil.com',
    '/%2E%2E//evil.com',
    '/./x',
    '/a/../x',
  ])('falls back for the dot-segment path %j', (value) => {
    expect(safeNextPath(value)).toBe(FALLBACK);
    expect(new URL(safeNextPath(value), 'https://requestluxury.com').origin).toBe('https://requestluxury.com');
  });

  it('never sends an admin off site after the second factor', () => {
    for (const value of ['/.//evil.com', '/..//evil.com', '/%2e//evil.com']) {
      expect(mfaNextPath(value)).toBe('/admin');
      expect(new URL(mfaNextPath(value), 'https://requestluxury.com').origin).toBe('https://requestluxury.com');
    }
  });

  it('accepts dots inside a path segment and in the query', () => {
    expect(safeNextPath('/journal/v1.2-notes')).toBe('/journal/v1.2-notes');
    expect(safeNextPath('/search?q=../x')).toBe('/search?q=../x');
  });
});
