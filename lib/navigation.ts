import type { TranslationKey } from './i18n';

/**
 * Site navigation (docs/REDESIGN_DEC2026_SPEC.md section 3), shared by the header (client) and
 * the footer (server). Labels are i18n keys; English is the source. Routes keep their slugs
 * (/supercars is "Motor Cars", /horology "Watches", /jewelry "Jewellery"). Some routes are
 * built by later stages (/dining, /experiences, /membership, /awards, /results).
 */
export interface NavLink {
  href: string;
  key: TranslationKey;
}

/** Header category row, in order. */
export const CATEGORY_LINKS: NavLink[] = [
  { href: '/residences', key: 'nav.residences' },
  { href: '/supercars', key: 'nav.supercars' },
  { href: '/yachts', key: 'nav.yachts' },
  { href: '/aviation', key: 'nav.aviation' },
  { href: '/horology', key: 'nav.horology' },
  { href: '/jewelry', key: 'nav.jewelry' },
  { href: '/stays', key: 'nav.stays' },
  { href: '/dining', key: 'nav.dining' },
  { href: '/experiences', key: 'nav.experiences' },
  { href: '/auctions', key: 'nav.auctions' },
  { href: '/journal', key: 'nav.journal' },
];

/** Header utility row, left side. "Private Office" is the concierge. */
export const SERVICE_LINKS: NavLink[] = [
  { href: '/concierge', key: 'nav.private_office' },
  { href: '/membership', key: 'nav.membership' },
  { href: '/sell-with-us', key: 'nav.sell' },
];

/** Footer columns, on the night background. No newsletter: there is no working route for one. */
export const FOOTER_COLUMNS: Array<{ heading: TranslationKey; links: NavLink[] }> = [
  {
    heading: 'footer.marketplace',
    links: [
      { href: '/residences', key: 'nav.residences' },
      { href: '/supercars', key: 'nav.supercars' },
      { href: '/yachts', key: 'nav.yachts' },
      { href: '/aviation', key: 'nav.aviation' },
      { href: '/horology', key: 'nav.horology' },
      { href: '/jewelry', key: 'nav.jewelry' },
      { href: '/auctions', key: 'nav.auctions' },
    ],
  },
  {
    heading: 'footer.stays_experiences',
    links: [
      { href: '/stays', key: 'nav.stays' },
      { href: '/dining', key: 'nav.dining' },
      { href: '/experiences', key: 'nav.experiences' },
      { href: '/awards', key: 'footer.awards' },
    ],
  },
  {
    heading: 'footer.private_office',
    links: [
      { href: '/concierge', key: 'nav.private_office' },
      { href: '/membership', key: 'nav.membership' },
      { href: '/sell-with-us', key: 'nav.sell' },
      { href: '/contact', key: 'footer.contact' },
    ],
  },
  {
    heading: 'footer.company_legal',
    links: [
      { href: '/journal', key: 'nav.journal' },
      { href: '/results', key: 'footer.results' },
      { href: '/buyer-protection', key: 'footer.protection' },
      { href: '/privacy', key: 'footer.privacy' },
      { href: '/terms', key: 'footer.terms' },
    ],
  },
];

/** True when `href` is the current page or a parent of it. */
export function isActivePath(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}
