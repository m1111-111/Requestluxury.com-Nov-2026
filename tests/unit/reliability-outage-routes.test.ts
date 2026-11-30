import { describe, expect, it, vi } from 'vitest';

// Problem 15: the listing page and /api/listings when the database does not answer. The data
// readers are faked to throw DataUnavailableError, as lib/data.ts does during an outage.
const data = vi.hoisted(() => ({ getListingBySlug: vi.fn(), getSitemapListings: vi.fn(), getListingsByIds: vi.fn() }));
vi.mock('@/lib/data', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/data')>();
  return { ...actual, ...data };
});

const { DataUnavailableError } = await import('@/lib/data');
const listingPage = await import('@/app/(site)/listing/[slug]/page');
const listingsRoute = await import('@/app/api/listings/route');

const params = Promise.resolve({ slug: 'some-listing' });

describe('listing page during an outage', () => {
  it('gives a plain, unindexed title instead of failing the metadata', async () => {
    data.getListingBySlug.mockRejectedValueOnce(new DataUnavailableError('getListingBySlug'));
    const metadata = await listingPage.generateMetadata({ params });
    expect(metadata.title).toBe('Temporarily unavailable');
    expect(metadata.robots).toEqual({ index: false, follow: false });
  });

  it('still raises any other error', async () => {
    data.getListingBySlug.mockRejectedValueOnce(new Error('bug'));
    await expect(listingPage.generateMetadata({ params })).rejects.toThrow('bug');
  });

  it('lets the page body fail with the outage digest, so a cached copy is kept and pages/500.tsx is shown otherwise', async () => {
    data.getListingBySlug.mockRejectedValueOnce(new DataUnavailableError('getListingBySlug'));
    await expect(listingPage.default({ params })).rejects.toMatchObject({ digest: 'RL_DATA_UNAVAILABLE' });
  });

  it('pre-builds no listing pages when the database is down at build time', async () => {
    data.getSitemapListings.mockRejectedValueOnce(new DataUnavailableError('getSitemapListings'));
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(listingPage.generateStaticParams()).resolves.toEqual([]);
    spy.mockRestore();
  });
});

describe('GET /api/listings during an outage', () => {
  it('answers 503 with Retry-After and no-store, never an empty shortlist', async () => {
    data.getListingsByIds.mockRejectedValueOnce(new DataUnavailableError('getListingsByIds'));
    const response = await listingsRoute.GET(new Request('https://example.test/api/listings?ids=00000000-0000-4000-8000-000000000001'));
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe('120');
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(((await response.json()) as { error: string }).error).toBe('Listings are temporarily unavailable. Please try again in a few minutes.');
  });
});
