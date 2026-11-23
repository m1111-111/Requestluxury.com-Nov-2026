'use client';

import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { completeMfaVerification } from '@/app/admin-mfa/actions';
import type { MfaPanelMode } from '@/lib/admin-access';
import { getBrowserSupabase } from '@/lib/supabase/browser';

const FRIENDLY_NAME = 'RequestLuxury admin';

interface Enrolment {
  factorId: string;
  qrCode: string;
  secret: string;
}

/**
 * Sets up or checks the admin's authenticator app. Enrolment is offered only while
 * the account has no verified factor (mode chosen on the server by mfaPanelMode);
 * once one exists, the panel only asks for a code from it.
 */
export function MfaPanel({ mode, factorId, nextPath }: { mode: MfaPanelMode; factorId: string | null; nextPath: string }) {
  const router = useRouter();
  const supabase = getBrowserSupabase();
  const [enrolment, setEnrolment] = useState<Enrolment | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!supabase) {
    return <p className="text-sm text-stone">Accounts are not connected yet. Add the Supabase keys to switch on sign-in.</p>;
  }

  const startEnrolment = async () => {
    setBusy(true);
    setError(null);
    try {
      // An earlier attempt may have left an unverified factor behind; remove it first.
      const { data: listed } = await supabase.auth.mfa.listFactors();
      for (const factor of listed?.all ?? []) {
        if (factor.factor_type === 'totp' && factor.status !== 'verified') await supabase.auth.mfa.unenroll({ factorId: factor.id });
      }
      const { data, error: enrolError } = await supabase.auth.mfa.enroll({ factorType: 'totp', friendlyName: FRIENDLY_NAME });
      if (enrolError || !data) {
        setError('The authenticator could not be set up just now. Please reload the page and try again.');
        return;
      }
      setEnrolment({ factorId: data.id, qrCode: data.totp.qr_code, secret: data.totp.secret });
    } catch {
      setError('The authenticator could not be set up just now. Please reload the page and try again.');
    } finally {
      setBusy(false);
    }
  };

  const activeFactor = mode === 'verify' ? factorId : (enrolment?.factorId ?? null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!activeFactor) return;
    const digits = code.replace(/\s+/g, '');
    if (!/^\d{6}$/.test(digits)) {
      setError('Enter the 6-digit code shown in your authenticator app.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const { error: verifyError } = await supabase.auth.mfa.challengeAndVerify({ factorId: activeFactor, code: digits });
      if (verifyError) {
        setError('That code was not accepted. Codes change every 30 seconds: please enter the current one.');
        return;
      }
      const result = await completeMfaVerification(mode === 'enrol', nextPath);
      if (!result.ok) {
        setError(result.error ?? 'The code could not be confirmed. Please enter a new code.');
        return;
      }
      router.replace(result.next ?? '/admin');
      router.refresh();
    } catch {
      setError('Something went wrong. Please reload the page and try again.');
    } finally {
      setBusy(false);
    }
  };

  if (mode === 'enrol' && !enrolment) {
    return (
      <div className="grid gap-4">
        {error && (
          <p role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
            {error}
          </p>
        )}
        <button type="button" onClick={startEnrolment} disabled={busy} className="btn btn-dark w-full">
          {busy ? 'Preparing…' : 'Set up an authenticator app'}
        </button>
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="grid gap-4">
      {enrolment && (
        <div className="grid gap-3 border border-sand bg-ivory p-4">
          <p className="text-sm leading-relaxed text-charcoal">
            Scan this code with your authenticator app (for example Google Authenticator, Microsoft Authenticator or 1Password), then enter the 6-digit code it shows.
          </p>
          {/* Supabase returns the QR code as an SVG data URI. */}
          <img src={enrolment.qrCode} alt="QR code for your authenticator app" width={180} height={180} className="mx-auto h-[180px] w-[180px] bg-white p-2" />
          <p className="text-xs text-stone">Cannot scan it? Enter this key in the app instead:</p>
          <code className="block break-all border border-sand bg-white px-3 py-2 text-sm tracking-wider text-obsidian">{enrolment.secret}</code>
        </div>
      )}
      <div>
        <label className="label" htmlFor="mfa-code">
          6-digit code
        </label>
        <input
          id="mfa-code"
          value={code}
          onChange={(event) => setCode(event.target.value)}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={8}
          required
          autoFocus
          className="input text-center text-lg tracking-[0.4em]"
        />
      </div>
      {error && (
        <p role="alert" className="border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy || !activeFactor} className="btn btn-dark w-full">
        {busy ? 'Checking…' : 'Verify and continue'}
      </button>
    </form>
  );
}
