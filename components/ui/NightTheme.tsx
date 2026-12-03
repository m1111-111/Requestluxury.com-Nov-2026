import type { ReactNode } from 'react';

/**
 * NightTheme: wraps a page (or a section) in the night theme used for watches and jewellery.
 * It renders data-theme="night", which remaps the theme-aware tokens in app/globals.css:
 * bg-canvas, bg-surface, bg-mist, text-ink, text-slate, border-line, text-burgundy, .btn-*,
 * .input, .card and .eyebrow turn night/pearl/glow. When it sits inside <main id="main">,
 * the site header and any open modal turn dark as well (CSS :has, no JavaScript, no flash).
 * Server-component friendly. See lib/theme.ts for isNightVertical() and isNightPath().
 *
 * Props
 *   children   ReactNode
 *   as?        'div' | 'section' | 'article'   element, default 'div'
 *   enabled?   boolean   default true; pass isNightVertical(listing.vertical) on listing pages
 *                        so one component serves both themes
 *   className? string
 */
export function NightTheme({
  children,
  as: Tag = 'div',
  enabled = true,
  className = '',
}: {
  children: ReactNode;
  as?: 'div' | 'section' | 'article';
  enabled?: boolean;
  className?: string;
}) {
  if (!enabled) return <Tag className={className || undefined}>{children}</Tag>;
  return (
    <Tag data-theme="night" className={className || undefined}>
      {children}
    </Tag>
  );
}
