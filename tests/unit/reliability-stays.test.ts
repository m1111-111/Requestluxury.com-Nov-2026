import { existsSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leadSuccessView } from '@/components/forms/lead-success';
import { STAY_ENQUIRY_NOTICE, STAY_METADATA_KEYS, STAY_SUCCESS_COPY, STAY_TYPES, parseStayEnquiry } from '@/lib/stays';

const TODAY = new Date('2026-11-23T09:30:00Z');

function enquiry(metadata: Record<string, unknown> = {}, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    lead_type: 'stay_enquiry',
    name: 'Test Guest',
    email: 'Guest@Example.test',
    phone: '+44 20 7946 0000',
    message: 'Two bedrooms, please.',
    metadata: {
      stay_type: 'Chalet',
      destination: 'Verbier',
      arrival: '2027-01-10',
      departure: '2027-01-17',
      adults: '4',
      children: '2',
      budget_gbp_per_week: '£12,500',
      flexible_dates: 'Yes',
      source: 'stays',
      ...metadata,
    },
    ...extra,
  };
}

function errorOf(body: Record<string, unknown>): string | null {
  const result = parseStayEnquiry(body, TODAY);
  return result.ok ? null : result.error;
}

describe('parseStayEnquiry', () => {
  it('accepts a valid chalet enquiry and normalises it', () => {
    const result = parseStayEnquiry(enquiry(), TODAY);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.input).toEqual({
      leadType: 'stay_enquiry',
      name: 'Test Guest',
      email: 'guest@example.test',
      phone: '+44 20 7946 0000',
      message: 'Two bedrooms, please.',
      listingId: null,
      metadata: {
        stay_type: 'chalet',
        destination: 'Verbier',
        arrival: '2027-01-10',
        departure: '2027-01-17',
        adults: 4,
        children: 2,
        budget_gbp_per_week: 12500,
        flexible_dates: true,
        source: 'stays',
      },
    });
    expect(Object.keys(result.input.metadata).sort()).toEqual([...STAY_METADATA_KEYS].sort());
  });

  it('returns only whitelisted metadata keys when optional fields are left out', () => {
    const result = parseStayEnquiry(
      enquiry({ children: undefined, budget_gbp_per_week: '', flexible_dates: undefined, source: undefined }),
      TODAY,
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    for (const key of Object.keys(result.input.metadata)) expect(STAY_METADATA_KEYS).toContain(key);
    expect(result.input.metadata).toMatchObject({ children: 0, flexible_dates: false, source: 'stays' });
    expect(result.input.metadata).not.toHaveProperty('budget_gbp_per_week');
  });

  it('accepts every stay type, in any case, and nothing else', () => {
    for (const type of STAY_TYPES) {
      expect(errorOf(enquiry({ stay_type: type }))).toBeNull();
      expect(errorOf(enquiry({ stay_type: type.toUpperCase() }))).toBeNull();
    }
    expect(errorOf(enquiry({ stay_type: undefined }))).toMatch(/villa, a chalet or a cottage/);
    expect(errorOf(enquiry({ stay_type: 'yacht' }))).toMatch(/villa, a chalet or a cottage/);
    expect(errorOf(enquiry({ stay_type: 'hotel' }))).not.toBeNull();
  });

  it('maps flexible dates Yes, yes, true and on to true, and anything else to false', () => {
    for (const value of ['Yes', 'yes', 'true', 'on', true]) {
      const result = parseStayEnquiry(enquiry({ flexible_dates: value }), TODAY);
      expect(result.ok && result.input.metadata.flexible_dates).toBe(true);
    }
    for (const value of ['No', 'no', 'false', '', 'maybe', 1]) {
      const result = parseStayEnquiry(enquiry({ flexible_dates: value }), TODAY);
      expect(result.ok && result.input.metadata.flexible_dates).toBe(false);
    }
  });

  it('rejects a past arrival', () => {
    expect(errorOf(enquiry({ arrival: '2026-11-22', departure: '2026-11-29' }))).toMatch(/already passed/);
    // Today is allowed.
    expect(errorOf(enquiry({ arrival: '2026-11-23', departure: '2026-11-30' }))).toBeNull();
  });

  it('rejects a departure that is not after the arrival', () => {
    expect(errorOf(enquiry({ departure: '2027-01-10' }))).toMatch(/after the arrival/);
    expect(errorOf(enquiry({ departure: '2027-01-09' }))).toMatch(/after the arrival/);
  });

  it('rejects more than 60 nights', () => {
    expect(errorOf(enquiry({ arrival: '2027-01-01', departure: '2027-03-02' }))).toBeNull(); // 60 nights
    expect(errorOf(enquiry({ arrival: '2027-01-01', departure: '2027-03-03' }))).toMatch(/60 nights/);
  });

  it('rejects an arrival more than 2 years ahead', () => {
    expect(errorOf(enquiry({ arrival: '2028-11-23', departure: '2028-11-30' }))).toBeNull();
    expect(errorOf(enquiry({ arrival: '2028-11-24', departure: '2028-12-01' }))).toMatch(/within 2 years/);
  });

  it('rejects missing or impossible dates', () => {
    expect(errorOf(enquiry({ arrival: undefined }))).toMatch(/arrival and departure/);
    expect(errorOf(enquiry({ arrival: '10/01/2027' }))).toMatch(/arrival and departure/);
    expect(errorOf(enquiry({ arrival: '2027-02-30', departure: '2027-03-05' }))).toMatch(/arrival and departure/);
  });

  it('rejects 0 adults or more than 30', () => {
    expect(errorOf(enquiry({ adults: '0' }))).toMatch(/between 1 and 30 adults/);
    expect(errorOf(enquiry({ adults: 31 }))).toMatch(/between 1 and 30 adults/);
    expect(errorOf(enquiry({ adults: undefined }))).toMatch(/between 1 and 30 adults/);
    expect(errorOf(enquiry({ adults: '2.5' }))).toMatch(/between 1 and 30 adults/);
    expect(errorOf(enquiry({ adults: 30 }))).toBeNull();
    expect(errorOf(enquiry({ children: '-1' }))).toMatch(/children/);
  });

  it('rejects a negative budget', () => {
    expect(errorOf(enquiry({ budget_gbp_per_week: '-100' }))).toMatch(/weekly budget/);
    expect(errorOf(enquiry({ budget_gbp_per_week: -1 }))).toMatch(/weekly budget/);
    expect(errorOf(enquiry({ budget_gbp_per_week: 'lots' }))).toMatch(/weekly budget/);
    expect(errorOf(enquiry({ budget_gbp_per_week: '0' }))).toBeNull();
  });

  it('rejects any extra metadata key, so nothing can be bundled with the stay', () => {
    for (const key of ['flight', 'car_hire', 'ski_pass', 'transfer', 'yacht', 'amount', 'payment', 'lift_pass', 'listing_id']) {
      expect(errorOf(enquiry({ [key]: 'yes' }))).toBe('A stay enquiry covers one property and one stay only.');
    }
  });

  it('rejects a listing id, another lead type and a bad destination, name or email', () => {
    expect(errorOf(enquiry({}, { listing_id: '00000000-0000-4000-8000-000000000001' }))).toMatch(/one property and one stay/);
    expect(errorOf(enquiry({}, { lead_type: 'charter_request' }))).toMatch(/stays enquiry form/);
    expect(errorOf(enquiry({ destination: 'X' }))).toMatch(/destination/);
    expect(errorOf(enquiry({ destination: 'x'.repeat(121) }))).toMatch(/destination/);
    expect(errorOf(enquiry({}, { name: 'A' }))).toMatch(/name/);
    expect(errorOf(enquiry({}, { email: 'not-an-email' }))).toMatch(/email/);
    expect(errorOf({ name: 'Test Guest', email: 'guest@example.test' })).toMatch(/stay you have in mind/);
  });

  it('matches the database whitelist exactly', () => {
    expect([...STAY_METADATA_KEYS]).toEqual([
      'stay_type',
      'destination',
      'arrival',
      'departure',
      'adults',
      'children',
      'budget_gbp_per_week',
      'flexible_dates',
      'source',
    ]);
    expect([...STAY_TYPES]).toEqual(['villa', 'chalet', 'cottage']);
  });
});

/**
 * The route uses checkRateLimit, clientIp (lib/rate-limit.ts), getWriteClient
 * (lib/supabase/actor.ts) and submitLead (lib/leads.ts) from the security area
 * (spec 2.7). Vitest cannot mock a module file that does not exist yet, so these
 * route tests run once lib/supabase/actor.ts is present (after integration).
 */
const securityContractsPresent = existsSync(new URL('../../lib/supabase/actor.ts', import.meta.url));

describe.skipIf(!securityContractsPresent)('POST /api/stays/enquiry', () => {
  const allowed = new Map<string, boolean>();
  const checkRateLimit = vi.fn(async (key: string) => allowed.get(key) ?? true);
  const submitLead = vi.fn();
  const sendLeadEmails = vi.fn(async () => undefined);
  const sendEmail = vi.fn(async () => ({ ok: true, delivered: true }));
  const afterCallbacks: Array<() => unknown> = [];
  const writeClient = { rpc: vi.fn() };

  vi.doMock('@/lib/rate-limit', () => ({ checkRateLimit, clientIp: () => '203.0.113.7' }));
  vi.doMock('@/lib/supabase/actor', () => ({ getWriteClient: async () => ({ client: writeClient, userId: null }) }));
  vi.doMock('@/lib/leads', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@/lib/leads')>()),
    submitLead,
    sendLeadEmails,
  }));
  vi.doMock('@/lib/email', async (importOriginal) => ({ ...(await importOriginal<typeof import('@/lib/email')>()), sendEmail }));
  vi.doMock('next/server', async (importOriginal) => {
    const actual = await importOriginal<typeof import('next/server')>();
    return { ...actual, after: (callback: () => unknown) => afterCallbacks.push(callback) };
  });

  const receipt = {
    id: 'lead-1',
    reference: 'RL-2026-00042',
    protection_expires_at: '2027-11-23T00:00:00Z',
    lead_fee_tier_gbp: 0,
    dealer_name: null,
    dealer_whatsapp: null,
  };

  function post(body: unknown) {
    return new Request('https://requestluxury.com/api/stays/enquiry', { method: 'POST', body: JSON.stringify(body) });
  }

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(TODAY);
    allowed.clear();
    checkRateLimit.mockClear();
    submitLead.mockReset();
    sendLeadEmails.mockClear();
    sendEmail.mockClear();
    afterCallbacks.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('registers the enquiry, notifies the desk and sends the stays confirmation instead of the generic one', async () => {
    submitLead.mockResolvedValue({ ok: true, receipt });
    const { POST } = await import('@/app/api/stays/enquiry/route');
    const response = await POST(post(enquiry()));
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      receipt: { ...receipt, lead_fee_tier_gbp: 0, dealer_name: null, dealer_whatsapp: null },
      whatsapp_url: null,
    });
    expect(submitLead).toHaveBeenCalledWith(expect.objectContaining({ leadType: 'stay_enquiry', listingId: null }), writeClient);
    for (const callback of afterCallbacks) await callback();
    expect(sendLeadEmails).toHaveBeenCalledWith(receipt, expect.objectContaining({ leadType: 'stay_enquiry' }), { confirmToBuyer: false });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({ template: 'stay_enquiry_confirmation', to: 'guest@example.test' }));
    expect(checkRateLimit).toHaveBeenCalledWith('confirm:email:guest@example.test', 3, 86_400);
  });

  it('skips the guest confirmation after three in a day but still registers the enquiry', async () => {
    submitLead.mockResolvedValue({ ok: true, receipt });
    allowed.set('confirm:email:guest@example.test', false);
    const { POST } = await import('@/app/api/stays/enquiry/route');
    expect((await POST(post(enquiry()))).status).toBe(200);
    for (const callback of afterCallbacks) await callback();
    expect(sendLeadEmails).toHaveBeenCalledTimes(1);
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it('applies the per-minute and per-hour limits', async () => {
    const { POST } = await import('@/app/api/stays/enquiry/route');
    allowed.set('stays:ip:203.0.113.7', false);
    expect((await POST(post(enquiry()))).status).toBe(429);
    allowed.clear();
    allowed.set('stays-hour:ip:203.0.113.7', false);
    expect((await POST(post(enquiry()))).status).toBe(429);
    expect(submitLead).not.toHaveBeenCalled();
    expect(checkRateLimit).toHaveBeenCalledWith('stays:ip:203.0.113.7', 5, 60);
    expect(checkRateLimit).toHaveBeenCalledWith('stays-hour:ip:203.0.113.7', 20, 3600);
  });

  it('answers 400 for an invalid enquiry or a filled honeypot, and passes a 503 on with Retry-After', async () => {
    const { POST } = await import('@/app/api/stays/enquiry/route');
    expect((await POST(post(enquiry({ ski_pass: 'yes' })))).status).toBe(400);
    expect((await POST(post({ ...enquiry(), website: 'http://spam.test' }))).status).toBe(400);
    expect(submitLead).not.toHaveBeenCalled();
    submitLead.mockResolvedValue({ ok: false, status: 503, error: 'Our enquiry service is briefly unavailable. Please try again in a few minutes.' });
    const response = await POST(post(enquiry()));
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('120');
  });
});

describe('stay enquiry confirmation', () => {
  const receipt = { reference: 'RL-2026-00042', protection_expires_at: '2027-11-23T09:30:00Z' };
  const labels = { thanks: 'Thank you. Your request is registered.', reference: 'Your reference' };

  it('shows the reference and the stays notice, and never a protection date', () => {
    const view = leadSuccessView(receipt, STAY_SUCCESS_COPY, labels);
    const text = JSON.stringify(view);
    expect(text).not.toMatch(/Protected/i);
    expect(text).not.toContain('registered');
    expect(view.rows).toEqual([{ label: 'Your reference', value: 'RL-2026-00042' }]);
    expect(view.note).toBe(STAY_ENQUIRY_NOTICE);
  });

  it('keeps the introduction wording and protection date for every other form', () => {
    const view = leadSuccessView(receipt, undefined, labels);
    expect(view.title).toBe(labels.thanks);
    expect(view.rows.map((row) => row.label)).toEqual(['Your reference', 'Protected until']);
    expect(view.note).toBeNull();
  });
});
