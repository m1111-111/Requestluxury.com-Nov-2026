import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EmailMessage } from '@/lib/email';

const inserted: Array<Record<string, unknown>> = [];
let insertOutcome: 'ok' | 'error' | 'throw' = 'ok';

/** Fake service client: from('email_log').insert(row).abortSignal(signal) */
const fakeService = {
  from: vi.fn((table: string) => ({
    insert: (row: Record<string, unknown>) => {
      inserted.push({ table, ...row });
      return {
        abortSignal: async () => {
          if (insertOutcome === 'throw') throw new Error('fetch failed');
          return { error: insertOutcome === 'error' ? { message: 'relation "email_log" does not exist' } : null };
        },
      };
    },
  })),
};
let serviceAvailable = true;
vi.mock('@/lib/supabase/service', () => ({ getServiceClient: () => (serviceAvailable ? fakeService : null) }));

const resendSend = vi.fn(async () => ({ data: { id: 'msg_123' }, error: null as { message: string } | null }));
vi.mock('resend', () => ({
  Resend: class {
    emails = { send: resendSend };
  },
}));

const { sendEmail, stayEnquiryConfirmationEmail } = await import('@/lib/email');
const { STAY_ENQUIRY_NOTICE } = await import('@/lib/stays');

const SECRET_BODY = 'Buyer phone +44 7700 900123 and a private message';

function message(overrides: Partial<EmailMessage> = {}): EmailMessage {
  return {
    to: 'buyer@example.test',
    subject: 'Your private enquiry (RL-2026-00001)',
    html: `<p>${SECRET_BODY}</p>`,
    text: SECRET_BODY,
    template: 'lead_confirmation',
    related: { type: 'lead', id: 'lead-1' },
    ...overrides,
  };
}

let info: { mock: { calls: unknown[][] } };

beforeEach(() => {
  inserted.length = 0;
  insertOutcome = 'ok';
  serviceAvailable = true;
  resendSend.mockClear();
  fakeService.from.mockClear();
  info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('sendEmail without RESEND_API_KEY', () => {
  beforeEach(() => vi.stubEnv('RESEND_API_KEY', ''));

  it('prints the subject but never the body', async () => {
    const result = await sendEmail(message());
    expect(result).toEqual({ ok: true, delivered: false });
    const printed = info.mock.calls.map((call: unknown[]) => call.join(' ')).join('\n');
    expect(printed).toContain('Your private enquiry (RL-2026-00001)');
    expect(printed).toContain('lead_confirmation');
    expect(printed).not.toContain(SECRET_BODY);
    expect(printed).not.toContain('7700');
  });

  it('attempts one email_log row with status logged_only and no body', async () => {
    await sendEmail(message());
    expect(inserted).toHaveLength(1);
    expect(inserted[0]).toMatchObject({
      table: 'email_log',
      template: 'lead_confirmation',
      to_email: 'buyer@example.test',
      subject: 'Your private enquiry (RL-2026-00001)',
      status: 'logged_only',
      related_type: 'lead',
      related_id: 'lead-1',
    });
    expect(JSON.stringify(inserted[0])).not.toContain(SECRET_BODY);
  });

  it('records "other" when a message has no template', async () => {
    await sendEmail(message({ template: undefined, related: undefined }));
    expect(inserted[0]).toMatchObject({ template: 'other', related_type: null, related_id: null });
  });

  it('does not throw when the log insert fails or throws, or when there is no service key', async () => {
    insertOutcome = 'error';
    await expect(sendEmail(message())).resolves.toMatchObject({ ok: true });
    insertOutcome = 'throw';
    await expect(sendEmail(message())).resolves.toMatchObject({ ok: true });
    serviceAvailable = false;
    await expect(sendEmail(message())).resolves.toMatchObject({ ok: true });
  });

  it('attempts no log row for ops_alert', async () => {
    await sendEmail(message({ template: 'ops_alert', to: 'ops@example.test', subject: 'Outage' }));
    expect(inserted).toHaveLength(0);
    expect(fakeService.from).not.toHaveBeenCalled();
  });
});

describe('sendEmail with Resend', () => {
  beforeEach(() => vi.stubEnv('RESEND_API_KEY', 're_test_key'));

  it('logs a sent message with the provider id', async () => {
    const result = await sendEmail(message({ cc: ['desk@example.test'] }));
    expect(result).toEqual({ ok: true, delivered: true });
    expect(resendSend).toHaveBeenCalledTimes(1);
    expect(inserted[0]).toMatchObject({ status: 'sent', provider_id: 'msg_123', to_email: 'buyer@example.test, desk@example.test' });
  });

  it('logs a rejected message as failed and returns ok false', async () => {
    resendSend.mockResolvedValueOnce({ data: null as never, error: { message: 'domain not verified' } });
    const result = await sendEmail(message());
    expect(result).toMatchObject({ ok: false, delivered: false, error: 'domain not verified' });
    expect(inserted[0]).toMatchObject({ status: 'failed', error: 'domain not verified' });
  });

  it('a failing log insert does not make a sent message fail', async () => {
    insertOutcome = 'throw';
    await expect(sendEmail(message())).resolves.toEqual({ ok: true, delivered: true });
  });

  it('sends ops_alert without touching email_log', async () => {
    await sendEmail(message({ template: 'ops_alert' }));
    expect(resendSend).toHaveBeenCalledTimes(1);
    expect(fakeService.from).not.toHaveBeenCalled();
  });
});

describe('stayEnquiryConfirmationEmail', () => {
  const receipt = {
    id: 'lead-9',
    reference: 'RL-2026-00009',
    protection_expires_at: '2027-11-23T00:00:00Z',
    lead_fee_tier_gbp: 0,
    dealer_name: null,
    dealer_whatsapp: null,
  };
  const email = stayEnquiryConfirmationEmail(receipt, {
    name: 'Test Guest',
    email: 'guest@example.test',
    stayType: 'chalet',
    destination: 'Verbier',
    arrival: '2027-01-10',
    departure: '2027-01-17',
  });

  it('uses the stays template and carries the notice', () => {
    expect(email.template).toBe('stay_enquiry_confirmation');
    expect(email.related).toEqual({ type: 'lead', id: 'lead-9' });
    expect(email.to).toBe('guest@example.test');
    expect(email.text).toContain(STAY_ENQUIRY_NOTICE);
    expect(email.html).toContain(STAY_ENQUIRY_NOTICE);
    expect(email.text).toContain('RL-2026-00009');
  });

  it('links only to the site home and the contact page', () => {
    const hrefs = [...email.html.matchAll(/href="([^"]+)"/g)].map((match) => match[1]);
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(['https://requestluxury.com', 'https://requestluxury.com/contact']).toContain(href);
    const textUrls = email.text.match(/https?:\/\/\S+/g) ?? [];
    for (const url of textUrls) expect(['https://requestluxury.com', 'https://requestluxury.com/contact']).toContain(url);
  });

  it('mentions no other services and asks for no payment', () => {
    for (const word of ['charter', 'yacht', 'jet', 'car hire', 'transfer', 'ski pass', 'lift pass', 'sponsor', 'checkout', 'pay now']) {
      expect(email.text.toLowerCase()).not.toContain(word);
    }
  });
});
