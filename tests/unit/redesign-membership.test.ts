import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

// Redesign Dec 2026, Membership & Private Office stage: the membership tiers, the Private Office
// pages, the contact form and the journal. Pages are rendered to static HTML; no network, no database.
vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => createElement('a', { href, className }, children),
}));
vi.mock('next/navigation', () => ({
  notFound: () => {
    throw new Error('NEXT_NOT_FOUND');
  },
  useRouter: () => ({ push: () => {}, refresh: () => {} }),
  usePathname: () => '/',
}));

const { PreferencesProvider } = await import('@/components/providers/PreferencesProvider');
const membership = await import('@/lib/membership');
const { CONCIERGE_SERVICES, getConciergeService, AFFILIATES, PRIVATE_OFFICE_NAME, PRIVATE_OFFICE_HERO } = await import('@/lib/concierge');
const { JOURNAL, getArticle, pullQuoteAfterSection } = await import('@/lib/journal');
const { DEMO_LABEL } = await import('@/components/ui/DemoBadge');
const MembershipPage = (await import('@/app/(site)/membership/page')).default;
const membershipMeta = (await import('@/app/(site)/membership/page')).metadata;
const PrivateOfficePage = (await import('@/app/(site)/concierge/page')).default;
const privateOfficeMeta = (await import('@/app/(site)/concierge/page')).metadata;
const ServicePage = (await import('@/app/(site)/concierge/[service]/page')).default;
const ContactPage = (await import('@/app/(site)/contact/page')).default;
const JournalPage = (await import('@/app/(site)/journal/page')).default;
const ArticlePage = (await import('@/app/(site)/journal/[slug]/page')).default;
const SellWithUsPage = (await import('@/app/(site)/sell-with-us/page')).default;
const BuyerProtectionPage = (await import('@/app/(site)/buyer-protection/page')).default;

const RATES = { USD: 1, GBP: 0.79, EUR: 0.92, AED: 3.67, CHF: 0.88 } as never;

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(PreferencesProvider, { rates: RATES } as { rates: never; children: ReactNode }, node));
}

const UNSPLASH = /^https:\/\/images\.unsplash\.com\/photo-\d+-[0-9a-f]+\?/;
// Photos rejected for logos, trade marks or the wrong place (docs/DEMO_IMAGES.md).
const REJECTED = [
  '1792500285805-8b9b8a9f00e0',
  '1662384197911-e82189f4dc60',
  '1637718231776-382e68dc08df',
  '1697193303690-48521aa1b84d',
  '1757862351841-c6f7ac0b0201',
  '1704026437995-a4c44a5ebc1a',
  '1667035100694-ff123f76f17d',
];
// Hard rules from docs/REDESIGN_DEC2026_SPEC.md section 1: no beige, no numbered headings.
const BEIGE = /#(faf9f6|f3f0e8|e8e4da)|(cream|ivory|sand|alabaster|parchment|beige)/i;
const NUMBERED_HEADING = /<h[1-4][^>]*>\s*(0?\d+[.)]|step\s+\d)/i;

describe('membership tiers (lib/membership.ts)', () => {
  it('names the three tiers Collector, Patron and Private, in that order', () => {
    expect([...membership.MEMBERSHIP_TIER_NAMES]).toEqual(['Collector', 'Patron', 'Private']);
    expect(membership.MEMBERSHIP_TIERS.map((tier) => tier.name)).toEqual(['Collector', 'Patron', 'Private']);
  });

  it('quotes no figures: Collector is complimentary, the others are on application', () => {
    expect(membership.MEMBERSHIP_TIERS.map((tier) => tier.pricing)).toEqual(['Complimentary', 'On application', 'On application']);
    const copy = JSON.stringify([membership.MEMBERSHIP_TIERS, membership.MEMBERSHIP_FAQ, membership.MEMBERSHIP_NOTICE]);
    expect(copy).not.toMatch(/\d/);
    expect(copy).not.toMatch(/[£$€]/);
  });

  it('uses no programme terms borrowed from a jet operator', () => {
    const copy = JSON.stringify([membership.MEMBERSHIP_TIERS, membership.MEMBERSHIP_FAQ]);
    for (const word of ['Share', 'Card', 'Owner', 'Ferry', 'NetJets', 'Access', 'Signature']) expect(copy, word).not.toMatch(new RegExp(`\\b${word}\\b`, 'i'));
  });

  it('builds the comparison from the tiers, each tier including everything before it', () => {
    const features = membership.MEMBERSHIP_TIERS.flatMap((tier) => tier.adds);
    expect(membership.MEMBERSHIP_COMPARISON.map((row) => row.feature)).toEqual(features);
    expect(membership.membershipBenefits('Collector')).toEqual(membership.MEMBERSHIP_TIERS[0].adds);
    expect(membership.membershipBenefits('Private')).toEqual(features);
    const offMarket = membership.MEMBERSHIP_COMPARISON.find((row) => row.feature.includes('Request a lot'));
    expect(offMarket?.included).toEqual({ Collector: false, Patron: false, Private: true });
  });

  it('finds a tier by slug or name and nothing else', () => {
    expect(membership.getMembershipTier('patron')?.name).toBe('Patron');
    expect(membership.getMembershipTier('Private')?.slug).toBe('private');
    expect(membership.getMembershipTier('platinum')).toBeUndefined();
    expect(membership.MEMBERSHIP_HERO_IMAGE).toMatch(UNSPLASH);
  });
});

describe('/membership page', () => {
  const html = render(createElement(MembershipPage));

  it('labels every tier "Demonstration Listing" and says membership is not yet available', () => {
    expect((html.match(new RegExp(DEMO_LABEL, 'g')) ?? []).length).toBeGreaterThanOrEqual(4);
    expect(html).toContain('Membership is a demonstration and is not yet available.');
    expect(html).toContain('role="note"');
  });

  it('has an accessible comparison table and a details/summary FAQ', () => {
    expect(html).toContain('<table');
    expect(html).toContain('<caption');
    expect((html.match(/scope="col"/g) ?? []).length).toBe(4);
    expect((html.match(/scope="row"/g) ?? []).length).toBe(membership.MEMBERSHIP_COMPARISON.length + 1);
    expect(html).toContain('<span class="sr-only">Included</span>');
    expect(html).toContain('<span class="sr-only">Not included</span>');
    expect((html.match(/<details/g) ?? []).length).toBe(membership.MEMBERSHIP_FAQ.length);
    expect((html.match(/<summary/g) ?? []).length).toBe(membership.MEMBERSHIP_FAQ.length);
  });

  it('asks for the tier on the enquiry form, with the three tiers as options', () => {
    expect(html).toMatch(/<select id="rif-membership-tier"[^>]*required=""/);
    expect(html).toContain('Membership tier');
    for (const name of membership.MEMBERSHIP_TIER_NAMES) expect(html).toContain(`<option value="${name}">${name}</option>`);
    expect(html).toContain('id="request-information"');
    expect(html).toContain('Register interest');
  });

  it('shows every tier on a light hairline card, with no dark band on the page', () => {
    expect(html).not.toContain('theme-night');
    for (const tier of membership.MEMBERSHIP_TIERS) expect(html).toContain(`id="tier-${tier.slug}"`);
  });

  it('shows no prices, no numbered headings and is not indexed', () => {
    expect(html).not.toMatch(/[£€]\s?\d/);
    expect(html).not.toMatch(/<h[1-4][^>]*>\s*0?\d+[.)]?\s/);
    expect(html).not.toMatch(BEIGE);
    expect(membershipMeta.robots).toBeTruthy();
    expect(JSON.stringify(membershipMeta.robots)).toContain('"index":false');
  });
});

describe('Private Office (/concierge)', () => {
  it('keeps every service, lookup and affiliate export', () => {
    expect(CONCIERGE_SERVICES.length).toBe(8);
    for (const service of CONCIERGE_SERVICES) {
      expect(getConciergeService(service.slug)).toBe(service);
      expect(service.image, service.slug).toMatch(UNSPLASH);
      for (const id of REJECTED) expect(service.image, service.slug).not.toContain(id);
    }
    expect(getConciergeService('no-such-service')).toBeUndefined();
    expect(AFFILIATES.villiersJets).toMatch(/^https:\/\/www\.villiersjets\.com\//);
    expect(PRIVATE_OFFICE_HERO).toMatch(UNSPLASH);
  });

  it('titles the index "Private Office" and lists every service with a general enquiry form', () => {
    const html = render(createElement(PrivateOfficePage));
    expect(html).toMatch(/<h1[^>]*>Private Office<\/h1>/);
    expect(String(privateOfficeMeta.title)).toMatch(/^Private Office:/);
    for (const service of CONCIERGE_SERVICES) expect(html).toContain(`href="/concierge/${service.slug}"`);
    expect(html).toContain('href="/membership"');
    expect(html).toMatch(/<select id="rif-private-office-interest"/);
    // One italic label per section at most: the service cards carry small caps metadata, not labels.
    expect((html.match(/class="eyebrow/g) ?? []).length).toBeLessThan(CONCIERGE_SERVICES.length);
    expect(html).not.toMatch(BEIGE);
    expect(html).not.toMatch(NUMBERED_HEADING);
  });

  it('shows "Private Office" in the service breadcrumb, keeps the lead form and 404s an unknown service', async () => {
    const html = render(await ServicePage({ params: Promise.resolve({ service: 'private-jet-charter' }) }));
    expect(html).toContain(`<a href="/concierge" class="hover:text-burgundy">${PRIVATE_OFFICE_NAME}</a>`);
    expect(html).toMatch(/<h1[^>]*>Private Jet Charter<\/h1>/);
    expect(html).toContain('<form');
    await expect(ServicePage({ params: Promise.resolve({ service: 'no-such-service' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});

describe('/sell-with-us and /buyer-protection', () => {
  it('opens Sell With Us on a white header and keeps both ways to sell, the anchors and the application form', () => {
    const html = render(createElement(SellWithUsPage));
    expect(html).toMatch(/<h1[^>]*>Put your inventory in front of the world/);
    expect(html).not.toContain('theme-night');
    expect(html).not.toContain('hero-poster');
    expect(html).toContain('id="showroom"');
    expect(html).toContain('id="apply"');
    expect(html).toContain('href="#apply"');
    expect(html).toContain('<form');
    expect(html).not.toMatch(BEIGE);
    expect(html).not.toMatch(NUMBERED_HEADING);
  });

  it('opens Buyer Protection on a white header and points to the Private Office', () => {
    const html = render(createElement(BuyerProtectionPage));
    expect(html).toMatch(/<h1[^>]*>Registered, referenced and protected for/);
    expect(html).not.toContain('theme-night');
    expect(html).toContain('Speak to the Private Office');
    expect(html).not.toMatch(BEIGE);
  });
});

describe('/contact', () => {
  it('uses the request-information form with the topic list and the desk email', () => {
    const html = render(createElement(ContactPage));
    expect(html).toMatch(/<select id="rif-general-enquiry-topic"[^>]*required=""/);
    expect(html).toContain('<option value="Bespoke sourcing">Bespoke sourcing</option>');
    expect(html).toContain('mailto:concierge@requestluxury.com');
    expect(html).toContain('Send message');
  });
});

describe('journal', () => {
  it('quotes each pull quote word for word from its own article', () => {
    for (const article of JOURNAL) {
      expect(article.pullQuote, article.slug).toBeTruthy();
      const text = article.sections.flatMap((section) => section.paragraphs).join(' ');
      expect(text, article.slug).toContain(article.pullQuote);
      expect(article.image, article.slug).toMatch(UNSPLASH);
      for (const id of REJECTED) expect(article.image, article.slug).not.toContain(id);
      expect(pullQuoteAfterSection(article)).toBeLessThan(article.sections.length);
    }
    expect(getArticle('no-such-article')).toBeUndefined();
  });

  it('renders the list with the lead story first', () => {
    const html = render(createElement(JournalPage));
    expect(html.indexOf(JOURNAL[0].title)).toBeGreaterThan(-1);
    // Compare link positions, not titles: React escapes apostrophes in titles.
    const leadAt = html.indexOf(`href="/journal/${JOURNAL[0].slug}"`);
    for (const article of JOURNAL.slice(1)) expect(leadAt).toBeLessThan(html.indexOf(`href="/journal/${article.slug}"`));
    for (const article of JOURNAL) expect(html).toContain(`href="/journal/${article.slug}"`);
    expect(html).not.toMatch(BEIGE);
    expect(html).not.toMatch(NUMBERED_HEADING);
  });

  it('renders an article with a centred pull quote, escaped JSON-LD and a 404 for an unknown slug', async () => {
    const article = JOURNAL[2];
    const html = render(await ArticlePage({ params: Promise.resolve({ slug: article.slug }) }));
    expect(html).toContain('<blockquote');
    expect(html).toContain(article.pullQuote!.replace(/'/g, '&#x27;'));
    expect(html).toContain('application/ld+json');
    expect(html).not.toMatch(/<script type="application\/ld\+json">[^<]*<[^/]/);
    await expect(ArticlePage({ params: Promise.resolve({ slug: 'nope' }) })).rejects.toThrow('NEXT_NOT_FOUND');
  });
});
