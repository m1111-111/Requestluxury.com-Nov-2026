import { afterEach, describe, expect, it, vi } from 'vitest';
import { isIndexingAllowed, listingStructuredData, robotsConfig } from '@/lib/seo';
import type { Listing } from '@/types';

const SITE_URL = 'https://requestluxury.com';

function listing(overrides: Partial<Listing> = {}): Listing {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    dealer_id: null,
    title: 'Test motor yacht',
    slug: 'test-motor-yacht',
    vertical: 'yachts',
    description: 'A test listing.',
    public_price_usd: 1_250_000,
    display_currency: 'USD',
    price_on_request: false,
    sale_mode: 'direct_buy',
    deposit_amount_usd: 0,
    country: 'France',
    city: 'Antibes',
    property_status: 'ready',
    trakheesi_permit_number: null,
    images: ['https://example.test/one.jpg'],
    video_url: null,
    specs: {},
    is_auction: false,
    auction_end_time: null,
    starting_bid_usd: 0,
    current_highest_bid_usd: 0,
    bid_count: 0,
    has_reserve: false,
    reserve_met: false,
    quality_score: 50,
    is_featured: false,
    moderation_status: 'approved',
    is_showcase: false,
    deal_room_preview: [],
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
    ...overrides,
  } as Listing;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('isIndexingAllowed', () => {
  it('is true only for the exact value "true"', () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', 'true');
    expect(isIndexingAllowed()).toBe(true);
    for (const value of ['', 'TRUE', 'True', '1', 'yes', 'false', ' true']) {
      vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', value);
      expect(isIndexingAllowed()).toBe(false);
    }
  });

  it('is false when the variable is unset', () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', undefined as unknown as string);
    expect(isIndexingAllowed()).toBe(false);
  });
});

describe('robotsConfig', () => {
  it('blocks everything and has no sitemap while indexing is not allowed', () => {
    const config = robotsConfig(false, SITE_URL);
    expect(config.sitemap).toBeUndefined();
    expect(config.host).toBeUndefined();
    const rules = [config.rules].flat();
    expect(rules).toHaveLength(1);
    expect(rules[0].userAgent).toBe('*');
    expect([rules[0].disallow].flat()).toEqual(['/']);
    expect(rules[0].allow).toBeUndefined();
  });

  it('allows the site but keeps private areas out when indexing is allowed', () => {
    const config = robotsConfig(true, SITE_URL);
    expect(config.sitemap).toBe(`${SITE_URL}/sitemap.xml`);
    const rules = [config.rules].flat();
    expect(rules[0].allow).toBe('/');
    const disallow = [rules[0].disallow].flat();
    for (const path of ['/admin', '/admin-mfa', '/invoice', '/account', '/api/', '/checkout/']) {
      expect(disallow).toContain(path);
    }
    expect(disallow).not.toContain('/');
  });
});

describe('listingStructuredData', () => {
  it('returns null for a showcase listing', () => {
    expect(listingStructuredData(listing({ is_showcase: true }), SITE_URL)).toBeNull();
    expect(listingStructuredData(listing({ is_showcase: true, is_auction: true, sale_mode: 'timed_auction' }), SITE_URL)).toBeNull();
  });

  it('has no offer for an auction', () => {
    const data = listingStructuredData(listing({ is_auction: true, sale_mode: 'timed_auction' }), SITE_URL);
    expect(data).not.toBeNull();
    expect(data).not.toHaveProperty('offers');
  });

  it('has no offer for a price-on-request listing', () => {
    expect(listingStructuredData(listing({ price_on_request: true }), SITE_URL)).not.toHaveProperty('offers');
    expect(listingStructuredData(listing({ public_price_usd: null }), SITE_URL)).not.toHaveProperty('offers');
  });

  it('marks a normal direct-buy listing with a public price as InStock', () => {
    const data = listingStructuredData(listing(), SITE_URL);
    expect(data).toMatchObject({
      '@type': 'Product',
      name: 'Test motor yacht',
      url: `${SITE_URL}/listing/test-motor-yacht`,
      offers: { '@type': 'Offer', priceCurrency: 'USD', price: 1_250_000, availability: 'https://schema.org/InStock' },
    });
  });
});
