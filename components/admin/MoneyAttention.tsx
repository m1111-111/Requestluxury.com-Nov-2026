'use client';

import { useState } from 'react';
import { releaseListingHold, setAuctionResultStatus } from '@/app/admin/actions';
import { formatDate } from '@/lib/format';
import type { AdminMoneyAttention } from '@/types';
import { NoticeBar, useAdminAction } from './useAdminAction';

function usd(amount: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'USD' }).format(Number(amount) || 0);
}

function money(amount: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-GB', { style: 'currency', currency: currency.toUpperCase() }).format(Number(amount) || 0);
  } catch {
    return `${amount} ${currency}`;
  }
}

const ATTENTION_LABELS: Record<string, string> = {
  double_sale_refund_required: 'Paid twice for one item: refund one buyer in the Stripe Dashboard',
};

function ResultActions({ resultId }: { resultId: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const { pending, notice, setNotice, run } = useAdminAction();

  const submit = (status: 'paid' | 'cancelled') => {
    const question =
      status === 'paid'
        ? 'Mark this result as paid off-line? The listing will be archived.'
        : 'Cancel this result? The winner will no longer be able to pay online.';
    if (!window.confirm(question)) return;
    run(() => setAuctionResultStatus(resultId, status, note), () => setOpen(false));
  };

  if (!open) {
    return (
      <div className="grid gap-2">
        <NoticeBar notice={notice} onDismiss={() => setNotice(null)} />
        <button type="button" onClick={() => setOpen(true)} className="btn btn-outline">
          Settle or cancel
        </button>
      </div>
    );
  }

  return (
    <div className="grid min-w-[16rem] gap-2">
      <NoticeBar notice={notice} onDismiss={() => setNotice(null)} />
      <label className="label" htmlFor={`note-${resultId}`}>
        Note (required)
      </label>
      <input
        id={`note-${resultId}`}
        value={note}
        maxLength={500}
        onChange={(event) => setNote(event.target.value)}
        placeholder="For example: paid by bank transfer, reference …"
        className="input"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending || note.trim().length < 3} onClick={() => submit('paid')} className="btn btn-dark">
          Mark paid
        </button>
        <button type="button" disabled={pending || note.trim().length < 3} onClick={() => submit('cancelled')} className="btn btn-outline">
          Cancel result
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className="text-xs font-semibold text-stone hover:text-obsidian">
          Close
        </button>
      </div>
    </div>
  );
}

function HoldActions({ holdId }: { holdId: string }) {
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const { pending, notice, setNotice, run } = useAdminAction();

  const submit = () => {
    if (!window.confirm('Release this reservation? The item becomes available to other buyers. Any money already received must be refunded in the Stripe Dashboard.')) return;
    run(() => releaseListingHold(holdId, note), () => setOpen(false));
  };

  if (!open) {
    return (
      <div className="grid gap-2">
        <NoticeBar notice={notice} onDismiss={() => setNotice(null)} />
        <button type="button" onClick={() => setOpen(true)} className="btn btn-outline">
          Release
        </button>
      </div>
    );
  }

  return (
    <div className="grid min-w-[16rem] gap-2">
      <NoticeBar notice={notice} onDismiss={() => setNotice(null)} />
      <label className="label" htmlFor={`hold-note-${holdId}`}>
        Note (required)
      </label>
      <input
        id={`hold-note-${holdId}`}
        value={note}
        maxLength={500}
        onChange={(event) => setNote(event.target.value)}
        placeholder="For example: buyer confirmed the transfer will not be sent"
        className="input"
      />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={pending || note.trim().length < 3} onClick={submit} className="btn btn-dark">
          Release reservation
        </button>
        <button type="button" disabled={pending} onClick={() => setOpen(false)} className="text-xs font-semibold text-stone hover:text-obsidian">
          Close
        </button>
      </div>
    </div>
  );
}

/** Payments, reservations and auction results that need a person (admin_money_attention). */
export function MoneyAttention({ data }: { data: AdminMoneyAttention }) {
  const { payments, holds, results } = data;
  return (
    <div className="grid gap-8">
      <section className="border border-sand bg-white">
        <h2 className="border-b border-sand px-6 py-4 font-serif text-2xl text-obsidian">Payments needing attention</h2>
        {payments.length === 0 ? (
          <p className="px-6 py-6 text-sm text-stone">Nothing needs attention.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-rl">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Listing</th>
                  <th>Type</th>
                  <th>Amount</th>
                  <th>What to do</th>
                  <th>Stripe session</th>
                </tr>
              </thead>
              <tbody>
                {payments.map((payment) => (
                  <tr key={payment.id}>
                    <td className="whitespace-nowrap">{formatDate(payment.created_at, true)}</td>
                    <td>{payment.listing_title ?? '—'}</td>
                    <td className="capitalize">{payment.kind.replace(/_/g, ' ')}</td>
                    <td className="whitespace-nowrap font-semibold">{money(payment.amount_total, payment.currency)}</td>
                    <td>
                      <span className="chip chip-red">{ATTENTION_LABELS[payment.needs_attention] ?? payment.needs_attention}</span>
                    </td>
                    <td className="break-all text-xs">{payment.stripe_session_id}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="border border-sand bg-white">
        <h2 className="border-b border-sand px-6 py-4 font-serif text-2xl text-obsidian">Auction results awaiting payment</h2>
        {results.length === 0 ? (
          <p className="px-6 py-6 text-sm text-stone">No results are awaiting payment.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-rl">
              <thead>
                <tr>
                  <th>Lot</th>
                  <th>Invoice</th>
                  <th>Winner</th>
                  <th>Total due</th>
                  <th>Pay by</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {results.map((result) => (
                  <tr key={result.id}>
                    <td>
                      {result.listing_title}
                      {result.backfilled && <span className="chip ms-2">Closed before the upgrade</span>}
                    </td>
                    <td className="whitespace-nowrap">{result.invoice_number ?? '—'}</td>
                    <td className="break-all">{result.winner_email ?? '—'}</td>
                    <td className="whitespace-nowrap font-semibold">{usd(result.total_usd)}</td>
                    <td className="whitespace-nowrap">
                      {formatDate(result.payment_due_at)}
                      {result.overdue && <span className="chip chip-red ms-2">Overdue</span>}
                    </td>
                    <td>
                      <ResultActions resultId={result.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="border border-sand bg-white">
        <h2 className="border-b border-sand px-6 py-4 font-serif text-2xl text-obsidian">Active reservations</h2>
        {holds.length === 0 ? (
          <p className="px-6 py-6 text-sm text-stone">No items are reserved.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-rl">
              <thead>
                <tr>
                  <th>Listing</th>
                  <th>Type</th>
                  <th>Buyer</th>
                  <th>Reserved until</th>
                  <th>State</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {holds.map((hold) => (
                  <tr key={hold.id}>
                    <td>{hold.listing_title}</td>
                    <td className="capitalize">{hold.kind.replace(/_/g, ' ')}</td>
                    <td className="break-all">{hold.buyer_email}</td>
                    <td className="whitespace-nowrap">
                      {hold.expires_at ? formatDate(hold.expires_at, true) : 'Until the transfer arrives (released after 14 days)'}
                    </td>
                    <td>
                      {hold.payment_pending_at ? (
                        <span className={`chip ${hold.bank_transfer_overdue ? 'chip-red' : 'chip-gold'}`}>
                          {hold.bank_transfer_overdue ? 'Bank transfer overdue' : 'Bank transfer awaited'}
                        </span>
                      ) : hold.deposit_paid_at ? (
                        <span className="chip chip-green">Deposit paid</span>
                      ) : (
                        <span className="chip">At checkout</span>
                      )}
                    </td>
                    <td>
                      <HoldActions holdId={hold.id} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
