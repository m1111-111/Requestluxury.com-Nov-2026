import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getSessionContext } from '@/lib/auth';
import { SITE } from '@/lib/constants';
import { companyVatNumber, formatLondonDate, formatUsd, percentLabel } from '@/lib/money';
import { chargeCurrency } from '@/lib/stripe';
import type { AuctionResultStatus, Invoice } from '@/types';
import { PayInvoiceButton } from './PayInvoiceButton';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Invoice',
  robots: { index: false, follow: false },
};

const INVOICE_NUMBER = /^RLI-[0-9]{4}-[0-9]{5}$/;

const STATUS_LABELS: Record<AuctionResultStatus, string> = {
  awaiting_payment: 'Awaiting payment',
  paid: 'Paid',
  reserve_not_met: 'Reserve not met',
  no_bids: 'No bids',
  cancelled: 'Cancelled',
};

/** The seller block, from the company's environment settings; lines that are not set are left out. */
function sellerLines(showVatNumber: boolean): string[] {
  const vatNumber = showVatNumber ? companyVatNumber() : null;
  return [
    process.env.COMPANY_LEGAL_NAME?.trim() || 'RequestLuxury',
    process.env.COMPANY_REGISTERED_OFFICE?.trim() ? `Registered office: ${process.env.COMPANY_REGISTERED_OFFICE.trim()}` : '',
    process.env.COMPANY_NUMBER?.trim() ? `Company number ${process.env.COMPANY_NUMBER.trim()}` : '',
    vatNumber ? `VAT number ${vatNumber}` : '',
    SITE.conciergeEmail,
  ].filter(Boolean);
}

/**
 * The winning bidder's invoice for an auction lot, with the amounts frozen when the lot closed.
 * Only the winner (or an admin) can open it: my_invoice() returns nothing to anyone else, and
 * they get the normal "not found" page.
 */
export default async function InvoicePage({ params }: { params: Promise<{ number: string }> }) {
  const { number } = await params;
  if (!INVOICE_NUMBER.test(number)) notFound();
  const context = await getSessionContext();
  if (!context) notFound();
  const { data, error } = await context.supabase.rpc('my_invoice', { p_invoice_number: number });
  if (error) console.error(`[invoice] my_invoice failed: ${error.message}`);
  const invoice = (data as Invoice | null) ?? null;
  if (error || !invoice) notFound();

  const vatOn = Number(invoice.vat_rate) > 0;
  const currency = chargeCurrency();
  const buyerName = invoice.buyer.name || invoice.buyer.email || '';
  const payName = (invoice.buyer.name ?? '').trim().length >= 2 ? (invoice.buyer.name ?? '').trim() : (invoice.buyer.email ?? '').split('@')[0] || 'Winning bidder';

  const amountRows: Array<[string, number]> = [
    ['Hammer price', invoice.hammer_price_usd],
    [`Winning Bidder Premium (${percentLabel(Number(invoice.premium_rate))})`, invoice.premium_usd],
  ];
  if (vatOn) amountRows.push([`VAT on Winning Bidder Premium (${percentLabel(Number(invoice.vat_rate))})`, invoice.vat_usd]);

  return (
    <section className="container-rl max-w-3xl py-14 md:py-20">
      <p className="eyebrow">Invoice</p>
      <h1 className="display mt-4 text-4xl text-obsidian md:text-5xl">{invoice.invoice_number}</h1>

      <div className="mt-10 grid gap-6 sm:grid-cols-2">
        <div className="border border-sand bg-white p-6">
          <p className="label">From</p>
          {sellerLines(vatOn).map((line) => (
            <p key={line} className="text-sm leading-relaxed text-charcoal">
              {line}
            </p>
          ))}
        </div>
        <div className="border border-sand bg-white p-6">
          <p className="label">Billed to</p>
          {buyerName && <p className="text-sm font-semibold text-obsidian">{buyerName}</p>}
          {invoice.buyer.name && invoice.buyer.email && <p className="break-all text-sm text-charcoal">{invoice.buyer.email}</p>}
          {invoice.buyer.paddle && <p className="text-sm text-charcoal">Paddle {invoice.buyer.paddle}</p>}
        </div>
      </div>

      <dl className="mt-6 grid gap-2 border border-sand bg-white p-6 text-sm sm:grid-cols-2">
        <div>
          <dt className="label">Issued</dt>
          <dd>{formatLondonDate(invoice.issued_at)}</dd>
        </div>
        <div>
          <dt className="label">Payment due by</dt>
          <dd>{formatLondonDate(invoice.payment_due_at)}</dd>
        </div>
        <div>
          <dt className="label">Status</dt>
          <dd>
            {STATUS_LABELS[invoice.status] ?? invoice.status}
            {invoice.status === 'paid' && invoice.paid_at ? ` on ${formatLondonDate(invoice.paid_at)}` : ''}
          </dd>
        </div>
        <div>
          <dt className="label">Lot</dt>
          <dd>
            {invoice.listing.slug ? (
              <Link href={`/listing/${invoice.listing.slug}`} className="text-gold-deep underline underline-offset-2">
                {invoice.listing.title}
              </Link>
            ) : (
              invoice.listing.title
            )}
          </dd>
        </div>
      </dl>

      <dl className="mt-6 space-y-2 border border-sand bg-white p-6 text-sm">
        {amountRows.map(([label, amount]) => (
          <div key={label} className="flex justify-between gap-4">
            <dt className="text-stone">{label}</dt>
            <dd>{formatUsd(Number(amount))}</dd>
          </div>
        ))}
        <div className="flex justify-between gap-4 border-t border-sand pt-3 font-semibold text-obsidian">
          <dt>Total due</dt>
          <dd>{formatUsd(Number(invoice.total_usd))}</dd>
        </div>
      </dl>

      {currency !== 'usd' && (
        <p className="mt-4 text-xs leading-relaxed text-stone">
          Amounts are shown in US dollars. Payment is taken in {currency.toUpperCase()} at the exchange rate on the day of payment.
        </p>
      )}

      {invoice.status === 'awaiting_payment' && invoice.listing.id && (
        <div className="mt-8">
          <p className="mb-4 text-sm leading-relaxed text-charcoal">
            Please pay by {formatLondonDate(invoice.payment_due_at)}. To pay by bank transfer instead, email{' '}
            <a href={`mailto:${SITE.conciergeEmail}`} className="text-gold-deep underline underline-offset-2">
              {SITE.conciergeEmail}
            </a>{' '}
            quoting {invoice.invoice_number}.
          </p>
          <PayInvoiceButton listingId={invoice.listing.id} name={payName} email={invoice.buyer.email ?? ''} />
        </div>
      )}
    </section>
  );
}
