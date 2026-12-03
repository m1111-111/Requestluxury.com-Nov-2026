'use client';

import { useState } from 'react';
import { CreditCard } from 'lucide-react';

/** "Pay now" on an invoice: opens Stripe checkout for the winning bid (auction_settlement). */
export function PayInvoiceButton({ listingId, name, email }: { listingId: string; name: string; email: string }) {
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const pay = async () => {
    setBusy(true);
    setNotice(null);
    try {
      const response = await fetch('/api/stripe/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind: 'auction_settlement', listing_id: listingId, name, email }),
      });
      const body = (await response.json().catch(() => ({}))) as { url?: string; message?: string; error?: string };
      if (response.ok && body.url) {
        window.location.assign(body.url);
        return;
      }
      setNotice({
        tone: response.ok ? 'ok' : 'error',
        text: body.message || body.error || 'Something went wrong. Please try again or email the concierge desk.',
      });
    } catch {
      setNotice({ tone: 'error', text: 'Something went wrong. Please try again or email the concierge desk.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div>
      <button type="button" onClick={pay} disabled={busy} className="btn btn-primary w-full sm:w-auto">
        <CreditCard aria-hidden="true" className="h-4 w-4" />
        {busy ? 'Opening secure checkout…' : 'Pay now'}
      </button>
      {notice && (
        <p role={notice.tone === 'error' ? 'alert' : 'status'} className={`mt-3 text-sm ${notice.tone === 'error' ? 'text-red-700' : 'text-green-800'}`}>
          {notice.text}
        </p>
      )}
    </div>
  );
}
