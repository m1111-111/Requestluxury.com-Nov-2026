import type { Metadata, MetadataRoute } from 'next';
import type { Listing } from '@/types';
import { getVertical } from './constants';
import { truncate } from './format';
import { imageUrl } from './images';

/**
 * Search engines may index the site only when NEXT_PUBLIC_ALLOW_INDEXING is exactly
 * 'true'. Anything else, including unset, blocks indexing, so a preview or a site
 * still showing illustrative listings is never indexed by accident.
 * next.config.mjs repeats this exact check for the X-Robots-Tag header.
 */
export function isIndexingAllowed(): boolean {
  return process.env.NEXT_PUBLIC_ALLOW_INDEXING === 'true';
}

/** Page metadata `robots` value used while indexing is blocked. */
export const BLOCKED_ROBOTS: NonNullable<Metadata['robots']> = {
  index: false,
  follow: false,
  googleBot: { index: false, follow: false },
};

/** Paths that are never useful in search results. */
const PRIVATE_PATHS = [
  '/admin',
  '/admin-mfa',
  '/dealer',
  '/account',
  '/api/',
  '/auth/',
  '/checkout/',
  '/invoice',
  '/sponsor/',
  '/saved',
  '/sign-in',
];

export function robotsConfig(allowed: boolean, siteUrl: string): MetadataRoute.Robots {
  if (!allowed) {
    return { rules: [{ userAgent: '*', disallow: '/' }] };
  }
  return {
    rules: [{ userAgent: '*', allow: '/', disallow: PRIVATE_PATHS }],
    sitemap: `${siteUrl}/sitemap.xml`,
    host: siteUrl,
  };
}

/**
 * schema.org Product data for a listing page. Showcase (illustrative) lots get none.
 * An Offer marked InStock is emitted only for a real, non-auction listing with a
 * public price; auctions and "price on request" listings have no offer.
 */
export function listingStructuredData(listing: Listing, siteUrl: string): Record<string, unknown> | null {
  if (listing.is_showcase) return null;
  const url = `${siteUrl}/listing/${listing.slug}`;
  const hasPublicPrice = listing.public_price_usd !== null && listing.public_price_usd !== undefined && !listing.price_on_request;
  return {
    '@context': 'https://schema.org',
    '@type': 'Product',
    name: listing.title,
    description: truncate(listing.description, 500),
    image: listing.images.slice(0, 6).map((src) => imageUrl(src, 1200)),
    category: getVertical(listing.vertical)?.label,
    url,
    ...(hasPublicPrice && !listing.is_auction
      ? {
          offers: {
            '@type': 'Offer',
            priceCurrency: 'USD',
            price: listing.public_price_usd,
            availability: 'https://schema.org/InStock',
            url,
          },
        }
      : {}),
  };
}
