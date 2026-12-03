import { DEMO_LABEL } from '@/components/ui/DemoBadge';
import type { Fact } from '@/components/ui/FactCard';
import type { TranslationKey } from '@/lib/i18n';
import { JOURNAL, type JournalArticle } from '@/lib/journal';

/**
 * Copy and photographs for the home page (docs/REDESIGN_DEC2026_SPEC.md and the "Accepted" section of
 * docs/REDESIGN_DEC2026_GEMINI.md). Every photograph is an Unsplash image that was downloaded and
 * looked at before use; each id is recorded under "Home" in docs/DEMO_IMAGES.md.
 * No numbers, statistics or awards: the facts below describe how the platform works.
 */
const unsplash = (id: string) => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1600&q=80`;

/** Hero: a villa terrace with an infinity pool above a turquoise sea. */
export const HERO_IMAGE = unsplash('1790276319705-915c2b5585c9');

/** The hero photograph is presented as a demonstration listing, never as a property for sale. */
export const HERO_CAPTION = `${DEMO_LABEL} · A villa terrace above a turquoise sea · Illustrative only`;

export const HERO_SUBTITLE =
  'Residences, motor cars, yachts, aircraft, watches and jewellery, with a Private Office behind every enquiry.';

/** Three facts for the card that overlaps the hero. Each one is true of the platform as built. */
export const HOME_FACTS: Fact[] = [
  // Listings are saved as pending_review and only approved ones are shown (supabase/schema.sql, lib/data.ts).
  { label: 'Marketplace', value: 'Every listing is reviewed before it is published' },
  // A bid in the closing minutes extends the auction (anti-sniping rule in supabase/schema.sql).
  { label: 'Private auctions', value: 'Timed sales that extend when a late bid arrives' },
  // lib/concierge.ts: jet and yacht charter, asset sourcing, FX transfers, residency routes and insurance.
  { label: 'Private Office', value: 'Charter, sourcing and residency advice, arranged on request' },
];

export interface HomeTile {
  href: string;
  /** Category name, translated with the navigation labels. */
  labelKey: TranslationKey;
  caption: string;
  image: string;
}

/** The six core categories, in the header's order (an editorial 3x2 grid). */
export const HOME_CATEGORIES: HomeTile[] = [
  {
    href: '/residences',
    labelKey: 'nav.residences',
    caption: 'Villas, penthouses and estates',
    image: unsplash('1781795414968-8ece31826420'),
  },
  {
    href: '/supercars',
    labelKey: 'nav.supercars',
    caption: 'Modern supercars and collectors’ classics',
    image: unsplash('1732840124994-5039972a9a8d'),
  },
  {
    href: '/yachts',
    labelKey: 'nav.yachts',
    caption: 'Motor yachts, explorers and sailing yachts',
    image: unsplash('1569263979104-865ab7cd8d13'),
  },
  {
    href: '/aviation',
    labelKey: 'nav.aviation',
    caption: 'Business jets, turboprops and helicopters',
    image: unsplash('1684838200815-36eef38f353c'),
  },
  {
    href: '/horology',
    labelKey: 'nav.horology',
    caption: 'Fine watches to buy outright or bid on',
    image: unsplash('1633451238042-85d93d267866'),
  },
  {
    href: '/jewelry',
    labelKey: 'nav.jewelry',
    caption: 'Signed pieces and coloured stones',
    image: unsplash('1770722272510-ef28c6f57541'),
  },
];

/** The Stays / Dining / Experiences triptych. All three are introductions to independent partners. */
export const HOME_TRIPTYCH: HomeTile[] = [
  {
    href: '/stays',
    labelKey: 'nav.stays',
    caption: 'Hotels, villas, chalets and cottages',
    image: unsplash('1596178067639-5c6e68aea6dc'),
  },
  {
    href: '/dining',
    labelKey: 'nav.dining',
    caption: 'Restaurants and bars, with a table arranged on request',
    image: unsplash('1562050344-f7ad946cee35'),
  },
  {
    href: '/experiences',
    labelKey: 'nav.experiences',
    caption: 'Driving, flying, on the water and private access',
    image: unsplash('1783443799512-c9aeb557496f'),
  },
];

/** Private Office panel: a quiet study with a desk, a globe and a library ladder. */
export const PRIVATE_OFFICE_IMAGE = unsplash('1687676627046-094d418e29c3');

/** Membership tiers, named as in docs/REDESIGN_DEC2026_GEMINI.md section 5 (Accepted). */
export const MEMBERSHIP_TIERS = ['Collector', 'Patron', 'Private'] as const;

/** "Area of interest" answers for the home Request Information form. */
export const REQUEST_INTERESTS = [
  'Residences',
  'Motor Cars',
  'Yachts',
  'Aviation',
  'Watches',
  'Jewellery',
  'Stays',
  'Dining',
  'Experiences',
  'Private Office',
  'Membership',
  'Selling with RequestLuxury',
] as const;

/** Every photograph the home page shows, for the image register test. */
export const HOME_IMAGES: string[] = [
  HERO_IMAGE,
  PRIVATE_OFFICE_IMAGE,
  ...HOME_CATEGORIES.map((tile) => tile.image),
  ...HOME_TRIPTYCH.map((tile) => tile.image),
];

/** The most recent Journal stories, newest first. */
export function latestJournal(count = 2, articles: JournalArticle[] = JOURNAL): JournalArticle[] {
  return [...articles].sort((a, b) => b.publishedAt.localeCompare(a.publishedAt)).slice(0, Math.max(0, count));
}
