import type { ReactNode } from 'react';

/**
 * SectionLabel: the small Cormorant italic label above a section (the LVMH "Identity" style).
 * One per section at most, never a number. Server-component friendly.
 *
 * Props
 *   children   ReactNode                       the label text
 *   as?        'p' | 'span' | 'div'            element, default 'p'
 *   tone?      'default' | 'on-image'          'on-image' is white, for text over photographs;
 *                                               'default' is burgundy (glow in the night theme)
 *   className? string
 */
export function SectionLabel({
  children,
  as: Tag = 'p',
  tone = 'default',
  className = '',
}: {
  children: ReactNode;
  as?: 'p' | 'span' | 'div';
  tone?: 'default' | 'on-image';
  className?: string;
}) {
  return <Tag className={`eyebrow ${tone === 'on-image' ? 'text-white/90' : ''} ${className}`.trim()}>{children}</Tag>;
}
