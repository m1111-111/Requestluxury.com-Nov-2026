import { describe, expect, it } from 'vitest';
import {
  HOLD_PERIOD_ERROR,
  LIVE_AUCTION_LOCKED,
  friendlyDbError,
  parseHoldPeriodDays,
  parseListingForm,
  type ListingFormInput,
} from '@/lib/listing-form';

function holdListing(overrides: Partial<ListingFormInput> = {}): Partial<ListingFormInput> {
  return {
    title: 'Test watch for the hold period',
    vertical: 'horology',
    description: 'A test description that is comfortably longer than twenty characters.',
    price_usd: '250000',
    display_currency: 'USD',
    price_on_request: false,
    sale_mode: 'hold_deposit',
    deposit_amount_usd: '5000',
    country: 'United Kingdom',
    city: 'London',
    exact_address: '',
    property_status: '',
    trakheesi_permit_number: '',
    images: [],
    video_url: '',
    specs: '',
    deal_room_docs: [],
    auction_end_time: '',
    starting_bid_usd: '',
    reserve_price_usd: '',
    ...overrides,
  };
}

describe('parseHoldPeriodDays', () => {
  it('defaults to 7 when missing or blank', () => {
    expect(parseHoldPeriodDays(undefined)).toBe(7);
    expect(parseHoldPeriodDays(null)).toBe(7);
    expect(parseHoldPeriodDays('')).toBe(7);
    expect(parseHoldPeriodDays('  ')).toBe(7);
  });

  it('accepts whole days from 1 to 60', () => {
    expect(parseHoldPeriodDays('14')).toBe(14);
    expect(parseHoldPeriodDays(14)).toBe(14);
    expect(parseHoldPeriodDays('1')).toBe(1);
    expect(parseHoldPeriodDays(60)).toBe(60);
  });

  it.each([0, 61, '0', '61', -3, '7.5', 7.5, 'abc', '1e1', Number.NaN])('rejects %j', (value) => {
    expect(parseHoldPeriodDays(value)).toBeNull();
  });
});

describe('parseListingForm hold period', () => {
  it('uses 7 days when the field is missing', () => {
    const parsed = parseListingForm(holdListing());
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.row.hold_period_days).toBe(7);
  });

  it('accepts 14 days', () => {
    const parsed = parseListingForm(holdListing({ hold_period_days: '14' }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.row.hold_period_days).toBe(14);
  });

  it.each(['0', '61'])('rejects %s days with the editor message', (days) => {
    expect(parseListingForm(holdListing({ hold_period_days: days }))).toEqual({ ok: false, error: HOLD_PERIOD_ERROR });
    expect(HOLD_PERIOD_ERROR).toBe('Enter a hold period between 1 and 60 days.');
  });

  it('does not block another sale mode on a hidden hold period', () => {
    const parsed = parseListingForm(holdListing({ sale_mode: 'direct_buy', hold_period_days: '0' }));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.row.hold_period_days).toBe(7);
  });
});

describe('friendlyDbError', () => {
  it('shows the live auction message from the database unchanged', () => {
    expect(friendlyDbError(LIVE_AUCTION_LOCKED)).toBe('This auction is live or closed and can no longer be edited. Please contact the concierge desk.');
  });

  it('maps the hold period check constraint', () => {
    expect(friendlyDbError('new row for relation "listings" violates check constraint "listings_hold_period_days_check"')).toBe(HOLD_PERIOD_ERROR);
  });

  it('keeps the existing mappings', () => {
    expect(friendlyDbError('permission denied for table listings')).toBe('You do not have permission to make this change.');
    expect(friendlyDbError('something else')).toBe('The change could not be saved. Please check the details and try again.');
  });
});
