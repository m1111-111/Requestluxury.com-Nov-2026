import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Redesign Dec 2026, Foundation stage: the shared enquiry form, the demonstration labels and the
// night-theme helpers that later stages build on. No network and no database.
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => createElement('a', { href, className }, children),
}));

const { PreferencesProvider } = await import('@/components/providers/PreferencesProvider');
const { RequestInformationForm, HEARD_ABOUT_OPTIONS } = await import('@/components/forms/RequestInformationForm');
const { leadRequestBody, leadFullName } = await import('@/components/forms/lead-payload');
const { DemoBadge, DEMO_LABEL } = await import('@/components/ui/DemoBadge');
const { DemoNotice } = await import('@/components/ui/DemoNotice');
const { COUNTRIES, COUNTRY_NAMES } = await import('@/lib/countries');
const { parseLeadInput } = await import('@/lib/leads');
const { isNightPath, isNightVertical } = await import('@/lib/theme');

const RATES = { USD: 1, GBP: 0.79, EUR: 0.92, AED: 3.67, CHF: 0.88 } as never;

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(PreferencesProvider, { rates: RATES } as { rates: never; children: ReactNode }, node));
}

describe('RequestInformationForm', () => {
  const html = render(
    createElement(RequestInformationForm, { service: 'private_office', source: 'test', interests: ['Residences', 'Yachts'] }),
  );

  it('shows the spec fields in order: name, country, city, phone, email, interest, query, how you heard', () => {
    const order = ['First name', 'Last name', '>Country<', '>City<', 'Phone / WhatsApp', '>Email<', 'Area of interest', 'Your query (optional)', 'How did you hear about us?'];
    const positions = order.map((label) => html.indexOf(label));
    for (const [index, position] of positions.entries()) expect(position, order[index]).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('offers the full country list, the given interests and the seven "how did you hear" answers', () => {
    expect(html).toContain('<option value="United Kingdom">United Kingdom</option>');
    expect(html).toContain('<option value="Yachts">Yachts</option>');
    for (const answer of HEARD_ABOUT_OPTIONS) expect(html).toContain(`<option value="${answer}">${answer}</option>`);
    expect((html.match(/<option /g) ?? []).length).toBe(COUNTRIES.length + 2 + HEARD_ABOUT_OPTIONS.length + 3);
  });

  it('requires phone and leaves the query optional, with a consent line linking to /privacy', () => {
    expect(html).toMatch(/<input id="rif-private-office-phone" type="tel" required=""/);
    expect(html).not.toMatch(/<textarea[^>]*required/);
    expect(html).toContain('href="/privacy"');
    expect(html).toContain('Request information');
  });

  it('hides "Area of interest" when no interests are given and shows a side panel when asked', () => {
    const plain = render(
      createElement(RequestInformationForm, { service: 'dining', source: 'test', aside: createElement('p', null, 'Side panel text') }),
    );
    expect(plain).not.toContain('Area of interest');
    expect(plain).toContain('<aside');
    expect(plain).toContain('Side panel text');
  });

  it('can store the interest under another key, e.g. a membership tier', () => {
    const membership = render(
      createElement(RequestInformationForm, {
        service: 'membership',
        source: 'membership',
        interests: ['First tier', 'Second tier'],
        interestLabel: 'Membership tier',
        interestKey: 'tier',
      }),
    );
    expect(membership).toContain('<label class="label" for="rif-membership-tier">Membership tier</label>');
    expect(membership).not.toContain('rif-membership-interest');
  });

  it('can be put in the night theme', () => {
    const dark = render(createElement(RequestInformationForm, { service: 'watches', source: 'test', tone: 'dark' }));
    expect(dark).toContain('theme-night');
  });
});

describe('what an enquiry form posts', () => {
  const fields = [
    { name: 'country', label: 'Country', type: 'select' as const, options: ['United Kingdom'] },
    { name: 'city', label: 'City', type: 'text' as const },
    { name: 'interest', label: 'Area of interest', type: 'select' as const, options: ['Yachts'] },
    { name: 'heard_about', label: 'How did you hear about us?', type: 'select' as const, options: ['Press'] },
  ];

  it('joins First and Last name into the single name the API expects, and sends the metadata keys', () => {
    const body = leadRequestBody({
      leadType: 'concierge_service',
      listingId: null,
      name: '',
      firstName: ' Ada ',
      lastName: 'Lovelace ',
      splitName: true,
      email: 'ada@example.com',
      phone: '+44 20 7946 0000',
      message: '',
      website: '',
      metadata: { service: 'private_office', source: 'home' },
      fields,
      extra: { country: 'United Kingdom', city: ' London ', interest: 'Yachts', heard_about: 'Press' },
    });
    expect(body.lead_type).toBe('concierge_service');
    expect(body.name).toBe('Ada Lovelace');
    expect(body.metadata).toEqual({ service: 'private_office', source: 'home', country: 'United Kingdom', city: 'London', interest: 'Yachts', heard_about: 'Press' });
  });

  it('keeps the single name field unchanged for the existing forms', () => {
    expect(leadFullName({ name: 'Grace Hopper' })).toBe('Grace Hopper');
  });

  it('is accepted by the server-side parser with every metadata key kept (no whitelist refuses them)', () => {
    const parsed = parseLeadInput({
      lead_type: 'concierge_service',
      name: 'Ada Lovelace',
      email: 'ada@example.com',
      phone: '+44 20 7946 0000',
      metadata: { service: 'private_office', source: 'home', interest: 'Yachts', country: 'Côte d’Ivoire', city: 'Abidjan', heard_about: 'Recommendation' },
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.input.metadata).toEqual({ service: 'private_office', source: 'home', interest: 'Yachts', country: 'Côte d’Ivoire', city: 'Abidjan', heard_about: 'Recommendation' });
    }
  });

  it('keeps asset_inquiry { request: condition_report | private_viewing }', () => {
    for (const request of ['condition_report', 'private_viewing']) {
      const parsed = parseLeadInput({ lead_type: 'asset_inquiry', name: 'Ada Lovelace', email: 'ada@example.com', metadata: { request } });
      expect(parsed.ok && parsed.input.metadata).toEqual({ request });
    }
  });
});

describe('demonstration labels', () => {
  it('DemoBadge always reads "Demonstration Listing"', () => {
    expect(DEMO_LABEL).toBe('Demonstration Listing');
    for (const tone of ['light', 'night', 'on-image'] as const) {
      expect(renderToStaticMarkup(createElement(DemoBadge, { tone }))).toContain('Demonstration Listing');
    }
  });

  it('DemoNotice reads "Demonstration Listing: illustrative only and not offered for sale."', () => {
    const html = renderToStaticMarkup(createElement(DemoNotice, null, 'Ask the Private Office.'));
    const text = html.replace(/<[^>]+>/g, '');
    expect(text.startsWith('Demonstration Listing: illustrative only and not offered for sale. Ask the Private Office.')).toBe(true);
    expect(html).toMatch(/^<p role="note"/);
  });
});

describe('country list', () => {
  it('is complete, unique, in British English and sorted A to Z', () => {
    expect(COUNTRIES.length).toBe(250);
    expect(new Set(COUNTRIES.map((country) => country.code)).size).toBe(COUNTRIES.length);
    expect(new Set(COUNTRY_NAMES).size).toBe(COUNTRY_NAMES.length);
    expect(COUNTRY_NAMES).toContain('United Kingdom');
    expect(COUNTRY_NAMES).toContain('United States');
    expect(COUNTRY_NAMES.some((name) => name.includes('&'))).toBe(false);
    expect([...COUNTRY_NAMES].sort((a, b) => a.localeCompare(b, 'en-GB'))).toEqual(COUNTRY_NAMES);
  });
});

describe('night theme helpers', () => {
  it('treats watches and jewellery as night verticals only', () => {
    expect(isNightVertical('horology')).toBe(true);
    expect(isNightVertical('jewelry')).toBe(true);
    expect(isNightVertical('yachts')).toBe(false);
    expect(isNightVertical(null)).toBe(false);
  });

  it('recognises the night category paths, ignoring query strings', () => {
    expect(isNightPath('/horology')).toBe(true);
    expect(isNightPath('/jewelry?sort=new')).toBe(true);
    expect(isNightPath('/residences')).toBe(false);
    expect(isNightPath('/listing/horology-something')).toBe(false);
    expect(isNightPath('/')).toBe(false);
    expect(isNightPath(undefined)).toBe(false);
  });
});
