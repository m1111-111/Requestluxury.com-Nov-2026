import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { MfaPanel } from '@/components/admin/MfaPanel';
import { Logo } from '@/components/layout/Logo';
import { mfaPanelMode } from '@/lib/admin-access';
import { adminAccessFor, mfaNextPath, requireAdminRole } from '@/lib/auth';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Two-step verification',
  robots: { index: false, follow: false },
};

/**
 * Second factor for the admin area. Reached from middleware.ts and requireAdmin when
 * an admin has no aal2 session or their last authenticator code is over 12 hours old.
 */
export default async function AdminMfaPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const nextPath = mfaNextPath(next);
  const context = await requireAdminRole(nextPath);
  if ((await adminAccessFor(context)) === 'allow') redirect(nextPath);

  const { data } = await context.supabase.auth.mfa.listFactors();
  const { mode, factorId } = mfaPanelMode(data?.all);

  return (
    <main className="flex min-h-screen items-center justify-center bg-ivory px-4 py-16">
      <div className="w-full max-w-md border border-sand bg-white p-6 shadow-card md:p-8">
        <Logo compact />
        <p className="eyebrow mt-8">Admin</p>
        <h1 className="display mt-3 text-4xl text-obsidian">Two-step verification</h1>
        <p className="mt-4 text-sm leading-relaxed text-stone">
          {mode === 'enrol'
            ? 'The admin area needs a code from an authenticator app as well as your password. Set one up now; it takes a minute.'
            : 'Enter the 6-digit code from your authenticator app. You will be asked again every 12 hours.'}
        </p>
        <div className="mt-6">
          <MfaPanel mode={mode} factorId={factorId} nextPath={nextPath} />
        </div>
        <form action="/auth/sign-out" method="post" className="mt-8 border-t border-sand pt-5">
          <button type="submit" className="text-sm font-semibold text-stone hover:text-obsidian">
            Sign out
          </button>
        </form>
      </div>
    </main>
  );
}
