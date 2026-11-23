import { beforeEach, describe, expect, it, vi } from 'vitest';

// The upload signature route must apply the same admin check as every /admin action:
// an admin who has not passed the authenticator step gets no admin-folder signature.
const getSessionContext = vi.fn();
const adminAccessFor = vi.fn();
const signUpload = vi.fn((folder: string) => ({ folder, signature: 'sig' }));

vi.mock('@/lib/auth', () => ({
  getSessionContext: () => getSessionContext(),
  adminAccessFor: (context: unknown) => adminAccessFor(context),
}));
vi.mock('@/lib/cloudinary', () => ({ signUpload: (folder: string) => signUpload(folder) }));

import { POST } from '@/app/api/cloudinary/sign/route';

function adminContext() {
  return { profile: { role: 'admin' }, supabase: { rpc: vi.fn(async () => ({ data: [] })) } };
}

describe('POST /api/cloudinary/sign', () => {
  beforeEach(() => {
    getSessionContext.mockReset();
    adminAccessFor.mockReset();
    signUpload.mockClear();
  });

  it('asks visitors to sign in', async () => {
    getSessionContext.mockResolvedValue(null);
    const response = await POST();
    expect(response.status).toBe(401);
    expect(signUpload).not.toHaveBeenCalled();
  });

  it('refuses an admin who has not entered an authenticator code', async () => {
    getSessionContext.mockResolvedValue(adminContext());
    adminAccessFor.mockResolvedValue('mfa');
    const response = await POST();
    expect(response.status).toBe(403);
    expect(signUpload).not.toHaveBeenCalled();
  });

  it('signs admin-folder uploads once the admin check passes', async () => {
    getSessionContext.mockResolvedValue(adminContext());
    adminAccessFor.mockResolvedValue('allow');
    const response = await POST();
    expect(response.status).toBe(200);
    expect(signUpload).toHaveBeenCalledWith('requestluxury/admin');
  });

  it('still signs uploads for an active dealer', async () => {
    const rpc = vi.fn(async () => ({ data: [{ id: 'd1', status: 'approved' }] }));
    getSessionContext.mockResolvedValue({ profile: { role: 'dealer' }, supabase: { rpc } });
    const response = await POST();
    expect(response.status).toBe(200);
    expect(signUpload).toHaveBeenCalledWith('requestluxury/dealers/d1');
    expect(adminAccessFor).not.toHaveBeenCalled();
  });
});
