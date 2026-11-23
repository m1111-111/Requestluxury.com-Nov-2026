import type { PaymentStatus } from '@/types';

/**
 * Money rules shared by checkout, the webhook, the auction close and the invoice page.
 * Amounts are US dollars unless a name says otherwise.
 */

/** Highest VAT rate the configuration accepts (25%). */
export const MAX_VAT_RATE = 0.25;

const VAT_NUMBER = /^GB([0-9]{9}|[0-9]{12})$/;
const RATE = /^\d+(\.\d+)?$/;

/** BUYER_FEE_VAT_RATE as a decimal between 0 and 0.25. Anything else (missing, text, negative, too high) is 0. */
export function parseVatRate(raw: string | undefined): number {
  const text = (raw ?? '').trim();
  if (!RATE.test(text)) return 0;
  const rate = Number(text);
  return Number.isFinite(rate) && rate >= 0 && rate <= MAX_VAT_RATE ? rate : 0;
}

/** A UK VAT number: GB followed by 9 or 12 digits, ignoring spaces and case. A placeholder such as "TBC" fails. */
export function isValidVatNumber(raw: string | undefined): boolean {
  return VAT_NUMBER.test((raw ?? '').replace(/\s+/g, '').toUpperCase());
}

/** The VAT number as printed on invoices (spaces removed, upper case), or null when it is not valid. */
export function companyVatNumber(): string | null {
  const raw = process.env.COMPANY_VAT_NUMBER;
  return isValidVatNumber(raw) ? (raw ?? '').replace(/\s+/g, '').toUpperCase() : null;
}

const warned = new Set<string>();
function warnOnce(key: string, message: string) {
  if (warned.has(key)) return;
  warned.add(key);
  console.warn(message);
}

/**
 * VAT rate on the Buyer's Service Fee and the Winning Bidder Premium. It is 0 (VAT off) unless
 * BUYER_FEE_VAT_RATE is above 0 AND COMPANY_VAT_NUMBER is a valid UK VAT number, so VAT can never
 * be charged before the company is registered. It never applies to the item price or hammer price.
 */
export function buyerFeeVatRate(): number {
  const raw = (process.env.BUYER_FEE_VAT_RATE ?? '').trim();
  if (!raw) return 0;
  const rate = parseVatRate(raw);
  if (rate === 0) {
    if (Number(raw) !== 0) warnOnce('rate', '[money] BUYER_FEE_VAT_RATE is not a decimal between 0 and 0.25; VAT stays off.');
    return 0;
  }
  if (!isValidVatNumber(process.env.COMPANY_VAT_NUMBER)) {
    warnOnce('number', '[money] BUYER_FEE_VAT_RATE is set but COMPANY_VAT_NUMBER is missing or not valid; VAT stays off.');
    return 0;
  }
  return rate;
}

/**
 * Rounds to cents, half away from zero, the same as Postgres round(numeric, 2). The product is
 * first cut to 15 significant digits so binary noise (250.25 × 0.06 = 15.014999…) rounds the way
 * the exact decimal (15.015) does in the database.
 */
export function roundUsd(amount: number): number {
  if (!Number.isFinite(amount)) return 0;
  const cents = Number((Math.abs(amount) * 100).toPrecision(15));
  return (Math.sign(amount) * Math.round(cents)) / 100;
}

/** Direct purchase: price, Buyer's Service Fee, VAT on that fee only. */
export function directBuyAmounts(priceUsd: number, feeRate: number, vatRate: number) {
  const baseUsd = roundUsd(priceUsd);
  const feeUsd = roundUsd(baseUsd * feeRate);
  const vatUsd = roundUsd(feeUsd * vatRate);
  return { baseUsd, feeUsd, vatUsd, totalUsd: roundUsd(baseUsd + feeUsd + vatUsd) };
}

/** Auction invoice: hammer price, Winning Bidder Premium, VAT on the premium only (matches close_auction). */
export function auctionInvoiceAmounts(hammerUsd: number, premiumRate: number, vatRate: number) {
  const hammer = roundUsd(hammerUsd);
  const premiumUsd = roundUsd(hammer * premiumRate);
  const vatUsd = roundUsd(premiumUsd * vatRate);
  return { hammerUsd: hammer, premiumUsd, vatUsd, totalUsd: roundUsd(hammer + premiumUsd + vatUsd) };
}

const TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  pending: ['paid', 'failed', 'expired'],
  failed: ['paid'],
  expired: ['paid'],
  paid: ['refunded'],
  refunded: [],
};

/** Same rule as public.payment_status_allowed(): nothing returns to pending, and refunded is final. */
export function canTransitionPayment(from: PaymentStatus, to: PaymentStatus): boolean {
  if (from === to) return true;
  return (TRANSITIONS[from] ?? []).includes(to);
}

const londonTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });
const londonDate = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', day: 'numeric', month: 'long', year: 'numeric' });

function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? null : date;
}

/** '14:05 on 23 November 2026', in UK time. Empty for a missing or invalid date. */
export function formatLondonTime(iso: string): string {
  const date = parseDate(iso);
  return date ? `${londonTime.format(date)} on ${londonDate.format(date)}` : '';
}

/** '23 November 2026', in UK time. Empty for a missing or invalid date. */
export function formatLondonDate(iso: string | null | undefined): string {
  const date = parseDate(iso);
  return date ? londonDate.format(date) : '';
}

const usd = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Exact US dollar amount for invoices and settlement, e.g. 'US$1,060,000.00'. */
export function formatUsd(amount: number): string {
  return usd.format(Number.isFinite(amount) ? amount : 0);
}

/** 0.06 → '6%', 0.035 → '3.5%', 0.2 → '20%'. */
export function percentLabel(rate: number): string {
  const value = Math.round(rate * 1000) / 10;
  return `${Number.isInteger(value) ? value.toFixed(0) : value.toFixed(1)}%`;
}
