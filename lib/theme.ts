import type { Vertical } from '@/types';

/**
 * Night theme (docs/REDESIGN_DEC2026_SPEC.md section 2): watches and jewellery are shown on
 * a night background. The tokens are switched in app/globals.css by class="theme-night" or
 * data-theme="night" on a wrapper.
 *
 * How a page turns it on:
 *   - /horology and /jewelry category pages, and listing pages whose vertical is one of these,
 *     wrap their content in <NightTheme> (components/ui/NightTheme.tsx), which renders
 *     data-theme="night". Use isNightVertical(listing.vertical) on listing pages.
 *   - The header learns it two ways, so it is dark from the first paint with no flash:
 *     1. Header.tsx checks isNightPath(pathname) for the category pages;
 *     2. CSS: body:has(#main [data-theme="night"]) [data-site-header] covers every other page
 *        that renders a night wrapper (listing pages, whose URL does not name the vertical).
 */
export const NIGHT_VERTICALS: readonly Vertical[] = ['horology', 'jewelry'];

export function isNightVertical(vertical: string | null | undefined): boolean {
  return typeof vertical === 'string' && (NIGHT_VERTICALS as readonly string[]).includes(vertical);
}

/** True for the night category pages themselves: /horology and /jewelry (and anything below them). */
export function isNightPath(pathname: string | null | undefined): boolean {
  if (!pathname) return false;
  const first = pathname.split('?')[0].split('#')[0].split('/').filter(Boolean)[0];
  return isNightVertical(first);
}
