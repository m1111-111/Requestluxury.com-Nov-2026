import type { ReactNode } from 'react';
import { DEMO_LABEL } from './DemoBadge';

/** The fixed notice every demonstration detail page shows (docs/REDESIGN_DEC2026_GEMINI.md, Accepted 7). */
export const DEMO_NOTICE_TEXT = 'illustrative only and not offered for sale.';

/**
 * DemoNotice: the one-paragraph notice every demonstration detail page shows near the top.
 * It always reads "Demonstration Listing: illustrative only and not offered for sale." (the
 * wording accepted in docs/REDESIGN_DEC2026_GEMINI.md, which overrides the spec). Cards keep the
 * short DemoBadge label instead. Server-component friendly; role="note" so screen readers
 * announce it as an aside.
 *
 * Props
 *   children?  ReactNode   one extra sentence for this page, e.g. who handles enquiries, or for
 *                          stays and experiences that RequestLuxury acts only as an introducer
 *   tone?      'light' | 'night'   'light' (default) follows the page theme; 'night' forces dark
 *   className? string
 */
export function DemoNotice({
  children,
  tone = 'light',
  className = '',
}: {
  children?: ReactNode;
  tone?: 'light' | 'night';
  className?: string;
}) {
  const colours = tone === 'night' ? 'border-burgundy-glow bg-night-raised text-pearl' : 'border-burgundy bg-mist text-ink';
  return (
    <p role="note" className={`border-s-2 px-5 py-4 text-sm leading-relaxed ${colours} ${className}`.trim()}>
      <strong className="font-medium">{DEMO_LABEL}:</strong> {DEMO_NOTICE_TEXT}
      {children ? <> {children}</> : null}
    </p>
  );
}
