import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as React from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { Invoice } from '@/types';

// Vitest compiles .tsx with the classic JSX transform (React.createElement), which Next.js does not
// need; providing React globally lets the page render here without changing the test config.
(globalThis as { React?: typeof React }).React = React;

const fakes = vi.hoisted(() => ({
  context: null as null | { supabase: { rpc: (...args: unknown[]) => Promise<{ data: unknown; error: unknown }> } },
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
}));
vi.mock('@/lib/auth', () => ({ getSessionContext: async () => fakes.context }));

const { default: InvoicePage } = await import('@/app/(site)/invoice/[number]/page');

const NUMBER = 'RLI-2026-00042';

function invoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    invoice_number: NUMBER,
    issued_at: '2026-11-23T12:00:00Z',
    payment_due_at: '2026-11-30T12:00:00Z',
    status: 'awaiting_payment',
    listing: { id: '00000000-0000-4000-8000-0000000000aa', title: 'Test lot', slug: 'test-lot' },
    buyer: { name: 'Test Winner', email: 'winner@example.test', paddle: 'P-1001' },
    hammer_price_usd: 100000,
    premium_rate: 0.06,
    premium_usd: 6000,
    vat_rate: 0,
    vat_usd: 0,
    total_usd: 106000,
    paid_at: null,
    ...overrides,
  };
}

function signedIn(answer: Invoice | null) {
  const rpc = vi.fn(async () => ({ data: answer, error: null }));
  fakes.context = { supabase: { rpc } };
  return rpc;
}

async function render(number = NUMBER): Promise<string> {
  const element = (await InvoicePage({ params: Promise.resolve({ number }) })) as ReactElement;
  return renderToStaticMarkup(element);
}

beforeEach(() => {
  vi.stubEnv('STRIPE_CHECKOUT_CURRENCY', 'usd');
  vi.stubEnv('COMPANY_LEGAL_NAME', 'Example Trading Ltd');
  vi.stubEnv('COMPANY_NUMBER', '01234567');
  vi.stubEnv('COMPANY_REGISTERED_OFFICE', '1 Example Street, London');
  vi.stubEnv('COMPANY_VAT_NUMBER', '');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  fakes.context = null;
});

describe('/invoice/[number]', () => {
  it('shows the winner the frozen amounts and the seller block, with no VAT wording when VAT is off', async () => {
    const rpc = signedIn(invoice());
    const html = await render();
    expect(rpc).toHaveBeenCalledWith('my_invoice', { p_invoice_number: NUMBER });
    expect(html).toContain(NUMBER);
    expect(html).toContain('US$100,000.00');
    expect(html).toContain('Winning Bidder Premium (6%)');
    expect(html).toContain('US$6,000.00');
    expect(html).toContain('US$106,000.00');
    expect(html).toContain('Example Trading Ltd');
    expect(html).toContain('Company number 01234567');
    expect(html).toContain('30 November 2026');
    expect(html).toContain('Pay now');
    expect(html).not.toMatch(/VAT/);
    expect(html).not.toContain('Amounts are shown in US dollars');
  });

  it('shows the VAT line and the VAT number when VAT was charged', async () => {
    vi.stubEnv('COMPANY_VAT_NUMBER', 'GB 123 4567 89');
    signedIn(invoice({ vat_rate: 0.2, vat_usd: 1200, total_usd: 107200 }));
    const html = await render();
    expect(html).toContain('VAT on Winning Bidder Premium (20%)');
    expect(html).toContain('US$1,200.00');
    expect(html).toContain('VAT number GB123456789');
    expect(html).toContain('US$107,200.00');
  });

  it('explains the currency when payment is taken in pounds', async () => {
    vi.stubEnv('STRIPE_CHECKOUT_CURRENCY', 'gbp');
    signedIn(invoice());
    const html = await render();
    expect(html).toContain('Amounts are shown in US dollars. Payment is taken in GBP at the exchange rate on the day of payment.');
  });

  it('offers no payment button once the invoice is paid', async () => {
    signedIn(invoice({ status: 'paid', paid_at: '2026-11-24T10:00:00Z' }));
    const html = await render();
    expect(html).toContain('Paid on 24 November 2026');
    expect(html).not.toContain('Pay now');
  });

  it('is "not found" for another signed-in user (my_invoice returns nothing)', async () => {
    signedIn(null);
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('is "not found" for a visitor who is not signed in', async () => {
    fakes.context = null;
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });

  it('is "not found" for a malformed number, without asking the database', async () => {
    const rpc = signedIn(invoice());
    await expect(render('RLI-2026-1; drop')).rejects.toThrow('NEXT_NOT_FOUND');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('is "not found" when the database answers with an error', async () => {
    fakes.context = { supabase: { rpc: vi.fn(async () => ({ data: null, error: { message: 'permission denied' } })) } };
    await expect(render()).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
