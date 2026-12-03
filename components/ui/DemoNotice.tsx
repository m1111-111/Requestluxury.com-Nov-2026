import type { ReactNode } from 'react';
import { DEMO_LABEL } from './DemoBadge';

/**
 * DemoNotice: the one-paragraph notice every demonstration detail page shows near the top
 * (docs/REDESIGN_DEC2026_SPEC.md section 1). It starts with the fixed words "Demonstration
 * Listing." Server-component friendly; role="note" so screen readers announce it as an aside.
 *
 * Props
 *   subject?   string      what the page shows, used in the sentence: 'listing' (default),
 *                          'venue', 'stay', 'experience', 'membership tier', 'lot' …
 *   children?  ReactNode   one extra sentence for this page, e.g. who handles enquiries
 *   tone?      'light' | 'night'   'light' (default) follows the page theme; 'night' forces dark
 *   className? string
 */
export function DemoNotice({
  subject = 'listing',
  children,
  tone = 'light',
  className = '',
}: {
  subject?: string;
  children?: ReactNode;
  tone?: 'light' | 'night';
  className?: string;
}) {
  const colours = tone === 'night' ? 'border-burgundy-glow bg-night-raised text-pearl' : 'border-burgundy bg-mist text-ink';
  return (
    <p role="note" className={`border-s-2 px-5 py-4 text-sm leading-relaxed ${colours} ${className}`.trim()}>
      <strong className="font-semibold">{DEMO_LABEL}.</strong> This {subject} is a sample, shown so you can see how RequestLuxury
      presents it. The name, details, images and prices are illustrative, and it cannot be bought or booked.
      {children ? <> {children}</> : null}
    </p>
  );
}
