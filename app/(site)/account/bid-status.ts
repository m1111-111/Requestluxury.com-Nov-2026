import { formatDate } from '@/lib/format';
import type { MyBid } from '@/types';

export interface BidStatusLabel {
  label: string;
  tone: 'green' | 'red' | 'neutral';
  note?: string;
}

/**
 * The label shown against a bid on /account. It comes only from the status that
 * my_bids() works out in the database (reserve and result included), never from
 * the visitor's clock or the live highest bid.
 */
export function bidStatusLabel(
  bid: Pick<MyBid, 'status' | 'is_showcase' | 'invoice_number' | 'payment_status' | 'payment_due_at'>,
): BidStatusLabel {
  switch (bid.status) {
    case 'leading':
      return { label: 'Leading', tone: 'green' };
    case 'outbid':
      return { label: 'Outbid', tone: 'red' };
    case 'won':
      if (bid.payment_status === 'paid') return { label: 'Won: paid', tone: 'green' };
      if (bid.invoice_number) return { label: `Won: payment due ${formatDate(bid.payment_due_at)}`, tone: 'green' };
      return { label: 'Won: invoice being prepared', tone: 'green' };
    case 'reserve_not_met':
      return { label: 'Reserve not met', tone: 'neutral', note: 'Our concierge will contact you' };
    case 'lost':
      return { label: 'Not won', tone: 'neutral' };
    case 'void':
      return { label: bid.is_showcase ? 'Demonstration lot: no sale' : 'Lot withdrawn: no sale', tone: 'neutral' };
    default:
      return { label: 'Not won', tone: 'neutral' };
  }
}

/** Chip class for a label tone (existing chip styles). */
export function bidStatusChip(tone: BidStatusLabel['tone']): string {
  if (tone === 'green') return 'chip chip-green';
  if (tone === 'red') return 'chip chip-red';
  return 'chip';
}
