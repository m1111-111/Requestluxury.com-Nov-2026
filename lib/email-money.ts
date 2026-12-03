import type { ClosedLot } from '@/types';
import { SITE } from './constants';
import { adminEmail, type EmailMessage } from './email';
import { escapeHtml } from './format';
import { formatLondonDate, formatUsd, percentLabel } from './money';

// The same house layout as lib/email.ts (kept local: those helpers are private to that file).

function layout(heading: string, bodyHtml: string): string {
  return `<!doctype html>
<html lang="en">
<body style="margin:0;padding:0;background:#FFFFFF;font-family:Helvetica,Arial,sans-serif;color:#0E1220;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#FFFFFF;padding:32px 12px;">
<tr><td align="center">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" style="max-width:600px;width:100%;background:#ffffff;border:1px solid #E3E3E8;">
<tr><td style="background:#FFFFFF;padding:26px 32px;border-bottom:2px solid #7A1230;">
<div style="font-family:Georgia,'Times New Roman',serif;font-size:20px;letter-spacing:5px;color:#7A1230;">REQUEST LUXURY</div>
</td></tr>
<tr><td style="padding:32px;">
<h1 style="margin:0 0 18px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;line-height:1.25;color:#0E1220;">${escapeHtml(heading)}</h1>
${bodyHtml}
</td></tr>
<tr><td style="padding:20px 32px;border-top:1px solid #E3E3E8;font-size:12px;line-height:1.6;color:#5A6072;">
RequestLuxury &middot; <a href="${SITE.url}" style="color:#7A1230;">${SITE.url.replace(/^https?:\/\//, '')}</a> &middot; ${escapeHtml(SITE.conciergeEmail)}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>`;
}

type Pairs = Array<[string, string | null | undefined]>;

function rows(pairs: Pairs): string {
  const cells = pairs
    .filter(([, value]) => value !== null && value !== undefined && value !== '')
    .map(
      ([label, value]) =>
        `<tr><td style="padding:8px 12px 8px 0;font-size:12px;letter-spacing:1px;text-transform:uppercase;color:#5A6072;white-space:nowrap;vertical-align:top;">${escapeHtml(label)}</td><td style="padding:8px 0;font-size:14px;line-height:1.5;color:#0E1220;">${escapeHtml(value)}</td></tr>`,
    )
    .join('');
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="width:100%;border-top:1px solid #E3E3E8;border-bottom:1px solid #E3E3E8;margin:18px 0;">${cells}</table>`;
}

function paragraph(html: string): string {
  return `<p style="margin:0 0 14px;font-size:15px;line-height:1.65;color:#0E1220;">${html}</p>`;
}

function button(label: string, href: string): string {
  return `<p style="margin:22px 0 6px;"><a href="${escapeHtml(href)}" style="display:inline-block;background:#7A1230;color:#FFFFFF;text-decoration:none;font-size:13px;letter-spacing:2px;text-transform:uppercase;padding:14px 26px;">${escapeHtml(label)}</a></p>`;
}

function plain(pairs: Pairs): string {
  return pairs
    .filter(([, value]) => value)
    .map(([label, value]) => `${label}: ${value}`)
    .join('\n');
}

/** Hammer, premium, VAT (only when charged) and total, from the amounts frozen at close. */
function amountRows(lot: Pick<ClosedLot, 'hammer_price_usd' | 'premium_rate' | 'premium_usd' | 'vat_rate' | 'vat_usd' | 'total_usd'>): Pairs {
  const pairs: Pairs = [
    ['Hammer price', formatUsd(lot.hammer_price_usd)],
    [`Winning Bidder Premium (${percentLabel(lot.premium_rate)})`, formatUsd(lot.premium_usd)],
  ];
  if (lot.vat_usd > 0) pairs.push([`VAT on Winning Bidder Premium (${percentLabel(lot.vat_rate)})`, formatUsd(lot.vat_usd)]);
  pairs.push(['Total due', formatUsd(lot.total_usd)]);
  return pairs;
}

function invoiceUrl(invoiceNumber: string | null): string {
  return invoiceNumber ? `${SITE.url}/invoice/${encodeURIComponent(invoiceNumber)}` : `${SITE.url}/account`;
}

/** To the winning bidder of a sold lot, with the invoice and the payment deadline. */
export function auctionWonEmail(lot: ClosedLot): EmailMessage {
  const due = formatLondonDate(lot.payment_due_at);
  const pairs: Pairs = [['Lot', lot.title], ['Invoice', lot.invoice_number], ['Your paddle', lot.winner_paddle], ...amountRows(lot), ['Payment due by', due]];
  const greeting = lot.winner_name ? `Congratulations, ${escapeHtml(lot.winner_name)}.` : 'Congratulations.';
  const body =
    paragraph(`${greeting} You won <strong>${escapeHtml(lot.title)}</strong>. Your invoice is below.`) +
    rows(pairs) +
    paragraph(`Please pay by ${escapeHtml(due)} using the secure payment button on your invoice. If you would rather pay by bank transfer, reply to this email and our concierge desk will help.`) +
    button('View invoice', invoiceUrl(lot.invoice_number));
  return {
    to: lot.winner_email ?? adminEmail(),
    replyTo: adminEmail(),
    subject: `You won: ${lot.title}${lot.invoice_number ? ` (invoice ${lot.invoice_number})` : ''}`,
    html: layout('You won this lot', body),
    text: `Congratulations. You won ${lot.title}.\n\n${plain(pairs)}\n\nView your invoice: ${invoiceUrl(lot.invoice_number)}\n\nRequestLuxury Concierge\n${SITE.conciergeEmail}`,
    template: 'auction_won',
    related: { type: 'auction_result', id: lot.result_id },
  };
}

/** To the highest bidder when the reserve was not met: no sale, the concierge follows up. */
export function auctionReserveNotMetEmail(lot: ClosedLot): EmailMessage {
  const pairs: Pairs = [['Lot', lot.title], ['Your highest bid', formatUsd(lot.hammer_price_usd)], ['Your paddle', lot.winner_paddle]];
  const body =
    paragraph(`The auction for <strong>${escapeHtml(lot.title)}</strong> has closed. Yours was the highest bid, but it did not reach the seller's reserve price, so the lot was not sold and nothing is due.`) +
    rows(pairs) +
    paragraph('Our concierge will contact you to see whether a sale can still be agreed with the seller.');
  return {
    to: lot.winner_email ?? adminEmail(),
    replyTo: adminEmail(),
    subject: `Auction result: ${lot.title}`,
    html: layout('Reserve not met', body),
    text: `The auction for ${lot.title} has closed. Yours was the highest bid, but it did not reach the reserve price, so the lot was not sold and nothing is due.\n\n${plain(pairs)}\n\nOur concierge will contact you.\n\nRequestLuxury Concierge\n${SITE.conciergeEmail}`,
    template: 'auction_reserve_not_met',
    related: { type: 'auction_result', id: lot.result_id },
  };
}

const OUTCOME_LABELS: Record<ClosedLot['outcome'], string> = {
  sold: 'Sold',
  reserve_not_met: 'Reserve not met',
  no_bids: 'No bids',
  void: 'Void (demonstration or withdrawn)',
};

/** One summary to the concierge desk for the lots closed since the last run. */
export function auctionAdminSummaryEmail(lots: ClosedLot[]): EmailMessage {
  const blocks = lots.map((lot) => {
    const pairs: Pairs = [
      ['Lot', lot.title],
      ['Outcome', OUTCOME_LABELS[lot.outcome] ?? lot.outcome],
      ['Winner', lot.winner_email],
      ['Paddle', lot.winner_paddle],
      ['Invoice', lot.invoice_number],
      ['Total due', lot.outcome === 'sold' ? formatUsd(lot.total_usd) : null],
      ['Payment due by', lot.outcome === 'sold' ? formatLondonDate(lot.payment_due_at) : null],
    ];
    return pairs;
  });
  const count = lots.length;
  const heading = `${count} auction${count === 1 ? '' : 's'} closed`;
  return {
    to: adminEmail(),
    subject: `Auction results: ${count} lot${count === 1 ? '' : 's'} closed`,
    html: layout(heading, blocks.map(rows).join('') + button('Open admin', `${SITE.url}/admin`)),
    text: `${heading}\n\n${blocks.map(plain).join('\n\n')}\n\n${SITE.url}/admin`,
    template: 'auction_admin_summary',
    related: { type: 'auction_results', id: lots[0]?.result_id ?? 'none' },
  };
}

/** A second payment arrived for an item already sold or reserved for someone else. Never refunded automatically. */
export function paymentConflictEmail(p: { sessionId: string; listingTitle: string | null; amount: string; buyerEmail: string | null }): EmailMessage {
  const pairs: Pairs = [
    ['Asset', p.listingTitle],
    ['Amount', p.amount],
    ['Client', p.buyerEmail],
    ['Stripe session', p.sessionId],
  ];
  const body =
    paragraph('A payment has been received for an item that was already sold or reserved for another buyer. The item has not been sold twice: this later payment is marked "double sale, refund required".') +
    rows(pairs) +
    paragraph('Please refund this payment in the Stripe Dashboard and contact the client. Nothing is refunded automatically.') +
    button('Open admin', `${SITE.url}/admin`);
  return {
    to: adminEmail(),
    subject: `Action needed: refund a second payment${p.listingTitle ? ` for ${p.listingTitle}` : ''}`,
    html: layout('Second payment received', body),
    text: `A payment has been received for an item that was already sold or reserved for another buyer.\n\n${plain(pairs)}\n\nPlease refund this payment in the Stripe Dashboard and contact the client. Nothing is refunded automatically.`,
    template: 'payment_conflict',
    related: { type: 'stripe_session', id: p.sessionId.slice(0, 120) },
  };
}
