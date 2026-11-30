import { afterEach, describe, expect, it, vi } from 'vitest';

// Problem 14 wiring: the sitemap and the X-Robots-Tag header follow NEXT_PUBLIC_ALLOW_INDEXING,
// and showcase lots never appear in the sitemap. No network: the listing reader is faked.
const getSitemapListings = vi.fn();
vi.mock('@/lib/data', () => ({ getSitemapListings }));

const { default: sitemap } = await import('@/app/sitemap');

type HeaderRule = { source: string; headers: Array<{ key: string; value: string }> };

async function nextConfigHeaders(): Promise<HeaderRule[]> {
  vi.resetModules();
  const { default: config } = (await import('../../next.config.mjs')) as { default: { headers: () => Promise<HeaderRule[]> } };
  return config.headers();
}

function robotsHeader(rules: HeaderRule[]): string | undefined {
  return rules.flatMap((rule) => rule.headers).find((header) => header.key === 'X-Robots-Tag')?.value;
}

describe('sitemap', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    getSitemapListings.mockReset();
  });

  it('lists the home page only while indexing is blocked, without reading listings', async () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', '');
    const entries = await sitemap();
    expect(entries.map((entry) => entry.url)).toEqual(['https://requestluxury.com/']);
    expect(getSitemapListings).not.toHaveBeenCalled();
  });

  it('lists real listings and /stays once indexing is allowed, and leaves showcase lots out', async () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', 'true');
    getSitemapListings.mockResolvedValue([
      { slug: 'real-yacht', is_showcase: false, updated_at: '2026-11-01T00:00:00Z' },
      { slug: 'showcase-lot', is_showcase: true, updated_at: '2026-11-01T00:00:00Z' },
    ]);
    const urls = (await sitemap()).map((entry) => entry.url);
    expect(urls).toContain('https://requestluxury.com/listing/real-yacht');
    expect(urls).toContain('https://requestluxury.com/stays');
    expect(urls).not.toContain('https://requestluxury.com/listing/showcase-lot');
  });
});

describe('X-Robots-Tag header (next.config.mjs)', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('is noindex, nofollow unless indexing is switched on', async () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', '');
    expect(robotsHeader(await nextConfigHeaders())).toBe('noindex, nofollow');
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', 'yes');
    expect(robotsHeader(await nextConfigHeaders())).toBe('noindex, nofollow');
  });

  it('is absent once NEXT_PUBLIC_ALLOW_INDEXING is exactly "true"', async () => {
    vi.stubEnv('NEXT_PUBLIC_ALLOW_INDEXING', 'true');
    expect(robotsHeader(await nextConfigHeaders())).toBeUndefined();
  });
});
