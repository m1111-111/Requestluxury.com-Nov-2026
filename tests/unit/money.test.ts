import { afterEach, describe, expect, it, vi } from 'vitest';
import { closeAuctionArgs } from '@/lib/auction-close';
import { holdDepositDescription, listingLineItems } from '@/lib/checkout-holds';
import { FEES } from '@/lib/constants';
import {
  auctionInvoiceAmounts,
  buyerFeeVatRate,
  canTransitionPayment,
  directBuyAmounts,
  formatLondonTime,
  isValidVatNumber,
  parseVatRate,
  percentLabel,
  roundUsd,
} from '@/lib/money';
import type { PaymentStatus } from '@/types';

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('parseVatRate', () => {
  it.each([
    [undefined, 0],
    ['', 0],
    ['abc', 0],
    ['-0.1', 0],
    ['0.26', 0],
    ['0.2', 0.2],
    ['0', 0],
    [' 0.05 ', 0.05],
  ])('%j gives %d', (raw, expected) => {
    expect(parseVatRate(raw)).toBe(expected);
  });
});

describe('isValidVatNumber', () => {
  it.each(['GB123456789', 'GB 123 4567 89', 'GB123456789012', 'gb123456789'])('accepts %s', (value) => {
    expect(isValidVatNumber(value)).toBe(true);
  });
  it.each(['TBC', 'GB12345', '123456789', '', undefined, 'GB1234567890'])('rejects %s', (value) => {
    expect(isValidVatNumber(value)).toBe(false);
  });
});

describe('buyerFeeVatRate (VAT off by default)', () => {
  it('is 0 when nothing is set', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '');
    vi.stubEnv('COMPANY_VAT_NUMBER', '');
    expect(buyerFeeVatRate()).toBe(0);
  });
  it('is 0 when the rate is set but the VAT number is missing', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '0.2');
    vi.stubEnv('COMPANY_VAT_NUMBER', '');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(buyerFeeVatRate()).toBe(0);
  });
  it('is 0 when the VAT number is a placeholder', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '0.2');
    vi.stubEnv('COMPANY_VAT_NUMBER', 'TBC');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(buyerFeeVatRate()).toBe(0);
  });
  it('is 0 for a rate outside 0-0.25 even with a valid number', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '20');
    vi.stubEnv('COMPANY_VAT_NUMBER', 'GB123456789');
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(buyerFeeVatRate()).toBe(0);
  });
  it('returns the rate only with a valid VAT number', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '0.2');
    vi.stubEnv('COMPANY_VAT_NUMBER', 'GB 123 4567 89');
    expect(buyerFeeVatRate()).toBe(0.2);
  });
});

describe('amounts', () => {
  it('direct buy without VAT has no VAT', () => {
    expect(directBuyAmounts(100000, 0.035, 0)).toEqual({ baseUsd: 100000, feeUsd: 3500, vatUsd: 0, totalUsd: 103500 });
  });
  it('direct buy with 20% VAT charges VAT on the fee only', () => {
    expect(directBuyAmounts(100000, 0.035, 0.2)).toEqual({ baseUsd: 100000, feeUsd: 3500, vatUsd: 700, totalUsd: 104200 });
  });
  // The same figures as close_auction: round(hammer * rate, 2), round(premium * vat, 2), half away from zero.
  it.each([
    [250000, 0.06, 0, { hammerUsd: 250000, premiumUsd: 15000, vatUsd: 0, totalUsd: 265000 }],
    [250.25, 0.06, 0.2, { hammerUsd: 250.25, premiumUsd: 15.02, vatUsd: 3, totalUsd: 268.27 }],
    [123456.78, 0.06, 0.2, { hammerUsd: 123456.78, premiumUsd: 7407.41, vatUsd: 1481.48, totalUsd: 132345.67 }],
  ])('auction invoice for %d at %d premium, %d VAT', (hammer, premium, vat, expected) => {
    expect(auctionInvoiceAmounts(hammer, premium, vat)).toEqual(expected);
  });
  it('rounds half away from zero like Postgres', () => {
    expect(roundUsd(1.005)).toBe(1.01);
    expect(roundUsd(2.675)).toBe(2.68);
    expect(roundUsd(15.015)).toBe(15.02);
  });
  it('labels percentages', () => {
    expect(percentLabel(0.06)).toBe('6%');
    expect(percentLabel(0.035)).toBe('3.5%');
    expect(percentLabel(0.2)).toBe('20%');
  });
});

describe('Stripe line items', () => {
  const build = (vatRate: number) => {
    const amounts = directBuyAmounts(100000, FEES.buyerServiceFeeRate, vatRate);
    return listingLineItems({
      currency: 'usd',
      reference: 'RL-2026-00001',
      base: { label: 'Test watch', description: 'Geneva, Switzerland. Purchase price.', minor: amounts.baseUsd * 100 },
      fee: { label: `Buyer's Service Fee (${percentLabel(FEES.buyerServiceFeeRate)})`, minor: Math.round(amounts.feeUsd * 100) },
      vat: { label: `VAT on Buyer's Service Fee (${percentLabel(vatRate)})`, minor: Math.round(amounts.vatUsd * 100) },
    });
  };
  it('with VAT off contain no VAT line and no "VAT" wording', () => {
    const items = build(0);
    expect(items).toHaveLength(2);
    expect(JSON.stringify(items)).not.toMatch(/VAT/);
  });
  it('with VAT on add "VAT on Buyer\'s Service Fee (20%)"', () => {
    const items = build(0.2);
    expect(items).toHaveLength(3);
    expect(items[2].price_data?.product_data?.name).toBe("VAT on Buyer's Service Fee (20%)");
    expect(items[2].price_data?.unit_amount).toBe(70000);
  });
  it('the hold deposit line promises only what the platform controls', () => {
    const text = holdDepositDescription(14);
    expect(text).toContain('we will not offer this item to anyone else on RequestLuxury for 14 days');
    expect(text).toContain('we ask the dealer to hold it for you');
    expect(text).not.toMatch(/VAT/);
  });
});

describe('canTransitionPayment', () => {
  const all: PaymentStatus[] = ['pending', 'paid', 'failed', 'expired', 'refunded'];
  const allowed = new Set(['pending>paid', 'pending>failed', 'pending>expired', 'failed>paid', 'expired>paid', 'paid>refunded']);
  for (const from of all) {
    for (const to of all) {
      const expected = from === to || allowed.has(`${from}>${to}`);
      it(`${from} -> ${to} is ${expected ? 'allowed' : 'refused'}`, () => {
        expect(canTransitionPayment(from, to)).toBe(expected);
      });
    }
  }
});

describe('formatLondonTime', () => {
  it('shows UK time in winter and summer', () => {
    expect(formatLondonTime('2026-11-23T14:05:00Z')).toBe('14:05 on 23 November 2026');
    expect(formatLondonTime('2026-07-01T09:30:00Z')).toBe('10:30 on 1 July 2026');
  });
  it('is empty for an invalid date', () => {
    expect(formatLondonTime('not a date')).toBe('');
  });
});

describe('closeAuctionArgs', () => {
  it('uses the premium, the VAT rate and the payment days', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '');
    expect(closeAuctionArgs()).toEqual({ p_premium_rate: FEES.auctionPremiumRate, p_vat_rate: 0, p_payment_days: FEES.auctionPaymentDays });
  });
  it('freezes the VAT rate only when VAT is switched on', () => {
    vi.stubEnv('BUYER_FEE_VAT_RATE', '0.2');
    vi.stubEnv('COMPANY_VAT_NUMBER', 'GB123456789');
    expect(closeAuctionArgs()).toEqual({ p_premium_rate: 0.06, p_vat_rate: 0.2, p_payment_days: 7 });
  });
});
