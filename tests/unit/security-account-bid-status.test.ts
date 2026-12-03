import { describe, expect, it } from 'vitest';
import { bidStatusChip, bidStatusLabel } from '@/app/(site)/account/bid-status';
import type { MyBid, MyBidStatus } from '@/types';

type BidFields = Pick<MyBid, 'status' | 'is_showcase' | 'invoice_number' | 'payment_status' | 'payment_due_at'>;

function bid(status: MyBidStatus, overrides: Partial<BidFields> = {}): BidFields {
  return { status, is_showcase: false, invoice_number: null, payment_status: null, payment_due_at: null, ...overrides };
}

const ALL: MyBidStatus[] = ['leading', 'outbid', 'won', 'reserve_not_met', 'lost', 'void'];

describe('bidStatusLabel', () => {
  it('maps leading and outbid', () => {
    expect(bidStatusLabel(bid('leading'))).toEqual({ label: 'Leading', tone: 'green' });
    expect(bidStatusLabel(bid('outbid'))).toEqual({ label: 'Outbid', tone: 'red' });
  });

  it('shows the payment deadline for a won lot with an invoice', () => {
    const result = bidStatusLabel(
      bid('won', { invoice_number: 'RLI-2026-00012', payment_status: 'awaiting_payment', payment_due_at: '2026-11-30T12:00:00Z' }),
    );
    expect(result.tone).toBe('green');
    expect(result.label).toBe('Won: payment due 30 Nov 2026');
  });

  it('says the invoice is being prepared for a won lot with no invoice number yet', () => {
    expect(bidStatusLabel(bid('won'))).toEqual({ label: 'Won: invoice being prepared', tone: 'green' });
  });

  it('says paid once the winner has paid', () => {
    expect(bidStatusLabel(bid('won', { invoice_number: 'RLI-2026-00012', payment_status: 'paid' }))).toEqual({ label: 'Won: paid', tone: 'green' });
  });

  it('reports a reserve not met with the concierge note', () => {
    expect(bidStatusLabel(bid('reserve_not_met'))).toEqual({ label: 'Reserve not met', tone: 'neutral', note: 'Our concierge will contact you' });
  });

  it('reports a lost lot as not won', () => {
    expect(bidStatusLabel(bid('lost'))).toEqual({ label: 'Not won', tone: 'neutral' });
  });

  it('distinguishes a demonstration lot from a withdrawn lot', () => {
    expect(bidStatusLabel(bid('void', { is_showcase: true }))).toEqual({ label: 'Demonstration lot: no sale', tone: 'neutral' });
    expect(bidStatusLabel(bid('void'))).toEqual({ label: 'Lot withdrawn: no sale', tone: 'neutral' });
  });

  it('never says "Won" for a reserve not met or a void lot, whatever the other fields say', () => {
    for (const status of ['reserve_not_met', 'void', 'lost', 'outbid', 'leading'] as MyBidStatus[]) {
      for (const overrides of [{}, { invoice_number: 'RLI-2026-00001', payment_status: 'paid' as const }, { is_showcase: true }]) {
        expect(bidStatusLabel(bid(status, overrides)).label).not.toMatch(/Won/);
      }
    }
  });

  it('gives every status a non-empty label', () => {
    for (const status of ALL) expect(bidStatusLabel(bid(status)).label.length).toBeGreaterThan(0);
  });

  it('never calls an unknown status a win', () => {
    expect(bidStatusLabel(bid('unexpected' as MyBidStatus)).label).not.toMatch(/Won/);
  });
});

describe('bidStatusChip', () => {
  it('uses the existing chip classes', () => {
    expect(bidStatusChip('green')).toBe('chip chip-green');
    expect(bidStatusChip('red')).toBe('chip chip-red');
    expect(bidStatusChip('neutral')).toBe('chip');
  });
});
