import type { ReactNode } from 'react';
import { SectionLabel } from './SectionLabel';

/**
 * SectionTitle: a section heading in the LVMH title style (thin uppercase sans, tracked 0.18em),
 * with an optional italic label above, an optional large serif display line, an intro and an
 * action (for example a "View all" link). No numbers. Server-component friendly.
 *
 * Props
 *   title      ReactNode                  the uppercase title
 *   label?     ReactNode                  SectionLabel shown above
 *   display?   ReactNode                  a Cormorant display heading. When given, the display line
 *                                          is the heading element and the title becomes a small
 *                                          uppercase kicker above it; without it, the title is the heading.
 *   intro?     ReactNode                  a short paragraph under the heading
 *   action?    ReactNode                  shown beside the heading on wide screens (start aligned only)
 *   as?        'h1' | 'h2' | 'h3'         heading element, default 'h2'
 *   align?     'start' | 'center'         default 'start'
 *   tone?      'default' | 'on-image'     'on-image' for white text over photographs
 *   id?        string                     id on the heading element, for aria-labelledby
 *   className? string
 */
export function SectionTitle({
  title,
  label,
  display,
  intro,
  action,
  as: Heading = 'h2',
  align = 'start',
  tone = 'default',
  id,
  className = '',
}: {
  title: ReactNode;
  label?: ReactNode;
  display?: ReactNode;
  intro?: ReactNode;
  action?: ReactNode;
  as?: 'h1' | 'h2' | 'h3';
  align?: 'start' | 'center';
  tone?: 'default' | 'on-image';
  id?: string;
  className?: string;
}) {
  const centred = align === 'center';
  const onImage = tone === 'on-image';
  const titleColour = onImage ? 'text-white' : 'text-ink';
  const introColour = onImage ? 'text-white/80' : 'text-slate';

  const heading = display ? (
    <>
      <p className={`title-caps text-xs md:text-[13px] ${onImage ? 'text-white/85' : 'text-slate'}`}>{title}</p>
      <Heading id={id} className={`display mt-4 text-4xl md:text-6xl ${titleColour}`}>
        {display}
      </Heading>
    </>
  ) : (
    <Heading id={id} className={`title-caps text-xl md:text-2xl ${titleColour}`}>
      {title}
    </Heading>
  );

  const text = (
    <div className={centred ? 'mx-auto max-w-3xl text-center' : 'max-w-3xl'}>
      {label && (
        <SectionLabel tone={tone} className="mb-3">
          {label}
        </SectionLabel>
      )}
      {heading}
      {intro && <p className={`mt-5 text-base leading-relaxed md:text-[17px] ${introColour} ${centred ? 'mx-auto max-w-2xl' : 'max-w-2xl'}`}>{intro}</p>}
    </div>
  );

  if (!action) return <div className={className}>{text}</div>;
  if (centred) {
    return (
      <div className={className}>
        {text}
        <div className="mt-6 flex justify-center">{action}</div>
      </div>
    );
  }
  return (
    <div className={`flex flex-col gap-5 md:flex-row md:items-end md:justify-between ${className}`}>
      {text}
      <div className="shrink-0">{action}</div>
    </div>
  );
}
