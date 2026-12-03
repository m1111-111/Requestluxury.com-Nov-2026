import { readFileSync } from 'node:fs';
import path from 'node:path';
import * as React from 'react';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Listing } from '@/types';

// Redesign Dec 2026, Home stage: the home page in the order of docs/REDESIGN_DEC2026_GEMINI.md
// ("Accepted" 4), its demonstration labelling and its outage behaviour. No network and no database:
// the listing readers are replaced, and the listing grid and sponsor banner (owned by other stages)
// are stubbed so this test checks only what the home page decides.
(globalThis as { React?: typeof React }).React = React;

const fakes = vi.hoisted(() => ({
  featured: [] as unknown[],
  auctions: [] as unknown[],
  auctionsError: null as unknown,
}));

vi.mock('next/link', () => ({
  default: ({ href, children, className }: { href: string; children: ReactNode; className?: string }) => createElement('a', { href, className }, children),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }), usePathname: () => '/' }));
vi.mock('@/lib/data', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/data')>()),
  getFeaturedListings: async (limit: number) => fakes.featured.slice(0, limit),
  getLiveAuctions: async () => {
    if (fakes.auctionsError) throw fakes.auctionsError;
    return fakes.auctions;
  },
  getSponsorFor: async () => null,
}));
vi.mock('@/components/listings/ListingGrid', () => ({
  ListingGrid: ({ listings }: { listings: Array<{ id: string; title: string }> }) =>
    createElement('ul', { 'data-grid': 'listings' }, listings.map((item) => createElement('li', { key: item.id, 'data-listing': item.id }, item.title))),
}));
vi.mock('@/components/sponsor/SponsorBanner', () => ({ SponsorBanner: () => null }));

const { default: HomePage, metadata, revalidate } = await import('@/app/(site)/page');
const { PreferencesProvider } = await import('@/components/providers/PreferencesProvider');
const { DataUnavailableError, isDataUnavailable } = await import('@/lib/data');
const content = await import('@/components/home/home-content');
const { JOURNAL } = await import('@/lib/journal');

const RATES = { USD: 1, GBP: 0.79, EUR: 0.92, AED: 3.67, CHF: 0.88 } as never;

function listing(id: string, title: string): Listing {
  return { id, title, slug: `slug-${id}` } as unknown as Listing;
}

async function renderHome(): Promise<string> {
  const page = await HomePage();
  return renderToStaticMarkup(createElement(PreferencesProvider, { rates: RATES } as { rates: never; children: ReactNode }, page));
}

/** The markup between one section heading id and the next section. */
function section(html: string, id: string): string {
  const start = html.indexOf(`id="${id}"`);
  expect(start, id).toBeGreaterThan(-1);
  const end = html.indexOf('<section', start);
  return html.slice(start, end === -1 ? undefined : end);
}

/** Visible running text: no scripts, no tags, and no drop-down options (the search price bands are data). */
function visibleText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<select[\s\S]*?<\/select>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');
}

beforeEach(() => {
  fakes.auctions = [listing('a1', 'Auction lot one'), listing('a2', 'Auction lot two')];
  fakes.featured = [listing('a1', 'Auction lot one'), ...['f1', 'f2', 'f3', 'f4', 'f5', 'f6', 'f7'].map((id) => listing(id, 'Featured lot'))];
  fakes.auctionsError = null;
});

describe('home page', () => {
  it('keeps the canonical URL and the two-minute regeneration', () => {
    expect(metadata).toEqual({ alternates: { canonical: '/' } });
    expect(revalidate).toBe(120);
  });

  it('shows the sections in the accepted order, with one h1', async () => {
    const html = await renderHome();
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    const order = ['home-hero-title', 'home-categories', 'home-auctions', 'home-featured', 'home-private-office', 'home-stays', 'home-journal', 'home-request'];
    const positions = order.map((id) => html.indexOf(`id="${id}"`));
    for (const [index, position] of positions.entries()) expect(position, order[index]).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it('names the hero photograph as a Demonstration Listing and keeps the search bar', async () => {
    const html = await renderHome();
    const hero = html.slice(0, html.indexOf('id="home-categories"'));
    expect(hero).toContain('Demonstration Listing · A villa terrace above a turquoise sea · Illustrative only');
    expect(hero).toContain('id="cb-keyword"');
    expect(hero).toContain('Bespoke Sourcing');
    expect(hero).not.toContain('48-Hour');
  });

  it('puts three plain facts on the card under the hero, with no figures', async () => {
    const html = await renderHome();
    for (const fact of content.HOME_FACTS) {
      expect(html).toContain(`<dt class="eyebrow text-slate">${fact.label}</dt>`);
      expect(String(fact.value)).not.toMatch(/\d/);
    }
    expect(content.HOME_FACTS).toHaveLength(3);
  });

  it('shows the six core categories only, in the header order', async () => {
    const categories = section(await renderHome(), 'home-categories');
    const hrefs = [...categories.matchAll(/<a href="(\/[a-z]+)"/g)].map((match) => match[1]).filter((href) => href !== '/search');
    expect(hrefs).toEqual(['/residences', '/supercars', '/yachts', '/aviation', '/horology', '/jewelry']);
    for (const label of ['Residences', 'Motor Cars', 'Yachts', 'Aviation', 'Watches', 'Jewellery']) expect(categories).toContain(label);
  });

  it('does not repeat a closing-soon lot in the featured grid, and shows at most six', async () => {
    const html = await renderHome();
    const auctions = section(html, 'home-auctions');
    const featured = section(html, 'home-featured');
    expect(auctions).toContain('data-listing="a1"');
    expect(featured).not.toContain('data-listing="a1"');
    expect(featured.match(/data-listing=/g)).toHaveLength(6);
  });

  it('leaves out the closing-soon section when no auction is open', async () => {
    fakes.auctions = [];
    const html = await renderHome();
    expect(html).not.toContain('id="home-auctions"');
    expect(html).toContain('id="home-featured"');
  });

  it('lets an outage reach the outage page instead of rendering an empty shop', async () => {
    fakes.auctionsError = new DataUnavailableError('getLiveAuctions');
    const failure = await HomePage().catch((error: unknown) => error);
    expect(isDataUnavailable(failure)).toBe(true);
  });

  it('carries Membership as one line in the Private Office panel, with the accepted tier names', async () => {
    const html = await renderHome();
    const panel = section(html, 'home-private-office');
    expect(panel).toContain('href="/concierge"');
    expect(panel).toContain('href="/membership"');
    expect(visibleText(panel)).toMatch(/Collector,\s+Patron\s+and\s+Private/);
    expect(visibleText(panel)).toContain('a demonstration and is not yet available');
    expect(html).not.toMatch(/\bSignature\b/);
  });

  it('shows the stays, dining and experiences triptych with the awards link under Dining and the introducer note', async () => {
    const triptych = section(await renderHome(), 'home-stays');
    const dining = triptych.indexOf('href="/dining"');
    const awards = triptych.indexOf('href="/awards"');
    const experiences = triptych.indexOf('href="/experiences"');
    expect(triptych.indexOf('href="/stays"')).toBeGreaterThan(-1);
    expect(dining).toBeLessThan(awards);
    expect(awards).toBeLessThan(experiences);
    expect(triptych).toContain('How we rate: the RequestLuxury Awards');
    expect(triptych).toContain('acts only as an introducer');
  });

  it('has no awards strip and no award medallions on the home page', async () => {
    const html = await renderHome();
    expect(html).not.toContain('/awards/');
    expect(html).not.toMatch(/Emerald|Sapphire|Platinum/);
  });

  it('shows the two newest Journal stories', async () => {
    const journal = section(await renderHome(), 'home-journal');
    const newest = [...JOURNAL].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, 2);
    for (const story of newest) expect(journal).toContain(`href="/journal/${story.slug}"`);
    expect(journal.match(/href="\/journal\/[^"]+"/g)).toHaveLength(2);
    expect(content.latestJournal(2).map((story) => story.slug)).toEqual(newest.map((story) => story.slug));
  });

  it('ends with the Request Information form for the Private Office, with a side panel', async () => {
    const request = section(await renderHome(), 'home-request');
    expect(request).toContain('id="home-rif-phone"');
    expect(request).toContain('How did you hear about us?');
    expect(request).toContain('<option value="Motor Cars">Motor Cars</option>');
    expect(request).toContain('<aside');
    expect(request).toContain('href="/privacy"');
  });

  it('keeps the optional hero film: a muted loop and a "Watch the film" button only when the films exist', async () => {
    const { Hero } = await import('@/components/home/Hero');
    const saved = { hero: process.env.NEXT_PUBLIC_HERO_VIDEO, explainer: process.env.NEXT_PUBLIC_EXPLAINER_VIDEO };
    const renderHero = () =>
      renderToStaticMarkup(createElement(PreferencesProvider, { rates: RATES } as { rates: never; children: ReactNode }, createElement(Hero)));
    const heroId = content.HERO_IMAGE.match(/photo-[0-9a-z]+-[0-9a-z]+/)?.[0] ?? '';
    try {
      process.env.NEXT_PUBLIC_HERO_VIDEO = '/videos/requestluxury-hero.mp4';
      process.env.NEXT_PUBLIC_EXPLAINER_VIDEO = '/videos/requestluxury-explainer.mp4';
      const withFilm = renderHero();
      expect(withFilm).toMatch(/<video[^>]*src="\/videos\/requestluxury-hero\.mp4"/);
      expect(withFilm).toMatch(/<video[^>]*autoPlay=""[^>]*loop=""|<video[^>]*autoplay=""[^>]*loop=""/i);
      expect(withFilm).toContain(heroId);
      expect(withFilm).toContain('Watch the film');

      delete process.env.NEXT_PUBLIC_HERO_VIDEO;
      delete process.env.NEXT_PUBLIC_EXPLAINER_VIDEO;
      const still = renderHero();
      expect(still).not.toContain('<video');
      expect(still).toMatch(new RegExp(`<img[^>]*${heroId}`));
      expect(still).not.toContain('Watch the film');
      expect(still).toContain(content.HERO_CAPTION);
    } finally {
      if (saved.hero === undefined) delete process.env.NEXT_PUBLIC_HERO_VIDEO;
      else process.env.NEXT_PUBLIC_HERO_VIDEO = saved.hero;
      if (saved.explainer === undefined) delete process.env.NEXT_PUBLIC_EXPLAINER_VIDEO;
      else process.env.NEXT_PUBLIC_EXPLAINER_VIDEO = saved.explainer;
    }
  });

  it('uses at most one italic label in each section below the hero', async () => {
    const html = await renderHome();
    const ids = ['home-categories', 'home-auctions', 'home-featured', 'home-private-office', 'home-stays', 'home-journal', 'home-request'];
    const chunks = html.split('<section').filter((chunk) => ids.some((id) => chunk.startsWith(` aria-labelledby="${id}"`)));
    expect(chunks).toHaveLength(ids.length);
    for (const chunk of chunks) expect(chunk.match(/class="eyebrow[\s"]/g)?.length ?? 0, chunk.slice(0, 40)).toBeLessThanOrEqual(1);
  });

  it('has no numbered headings, step numbers or figures in its text', async () => {
    const text = visibleText(await renderHome());
    expect(text).not.toMatch(/\bStep\s+\d/i);
    expect(text).not.toMatch(/\d/);
    expect(text).not.toContain('Showcase');
  });
});

describe('home photographs and colours', () => {
  const root = path.resolve(__dirname, '../..');
  const register = readFileSync(path.join(root, 'docs/DEMO_IMAGES.md'), 'utf8');

  it('uses only Unsplash photographs that are recorded in docs/DEMO_IMAGES.md', () => {
    expect(content.HOME_IMAGES.length).toBeGreaterThanOrEqual(11);
    for (const url of content.HOME_IMAGES) {
      expect(url.startsWith('https://images.unsplash.com/photo-')).toBe(true);
      const id = url.match(/photo-[0-9a-z]+-[0-9a-z]+/)?.[0] ?? '';
      expect(register, id).toContain(`\`${id}\``);
    }
  });

  it('uses no beige or warm off-white in the home files', () => {
    const files = ['app/(site)/page.tsx', 'components/home/Hero.tsx', 'components/home/HomeSection.tsx', 'components/home/CommandBar.tsx', 'components/home/home-content.ts'];
    for (const file of files) {
      const source = readFileSync(path.join(root, file), 'utf8').toLowerCase();
      for (const banned of ['#faf9f6', '#f3f0e8', '#e8e4da', 'beige', 'cream', 'ivory', 'alabaster', 'parchment']) {
        expect(source, `${file}: ${banned}`).not.toContain(banned);
      }
    }
  });
});
