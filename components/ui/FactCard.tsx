import type { ReactNode } from 'react';

export interface Fact {
  /** Small Cormorant italic label, e.g. "Location". */
  label: ReactNode;
  /** The plain value, e.g. "Geneva, Switzerland" or "Price on request". */
  value: ReactNode;
}

/**
 * FactCard: a white card of 2-4 label/value columns (the "fact card" under a hero). It can
 * overlap the bottom of the hero above it. Square corners, hairline border and, when it
 * overlaps, the one soft shadow the design allows. Server-component friendly.
 * Facts must be true or clearly demonstration content: never invented statistics.
 *
 * Props
 *   facts      Fact[]        2-4 items ({ label, value }); extra items are ignored
 *   overlap?   boolean       pull the card up over the previous block (default false);
 *                            wrap it in a .container-rl yourself so it lines up with the page
 *   title?     ReactNode     optional small uppercase caption above the columns
 *   className? string
 */
export function FactCard({
  facts,
  overlap = false,
  title,
  className = '',
}: {
  facts: Fact[];
  overlap?: boolean;
  title?: ReactNode;
  className?: string;
}) {
  const items = facts.slice(0, 4);
  const columns = items.length >= 4 ? 'md:grid-cols-4' : items.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2';
  return (
    <div
      className={`relative z-10 border border-line bg-surface px-6 py-7 md:px-10 md:py-9 ${overlap ? '-mt-16 shadow-card md:-mt-24' : ''} ${className}`.trim()}
    >
      {title && <p className="title-caps mb-6 text-xs text-slate">{title}</p>}
      <dl className={`grid gap-6 sm:grid-cols-2 ${columns} md:gap-0 md:divide-x md:divide-line rtl:md:divide-x-reverse`}>
        {items.map((fact, index) => (
          <div key={index} className="md:px-8 md:first:ps-0 md:last:pe-0">
            <dt className="eyebrow text-slate">{fact.label}</dt>
            <dd className="mt-1.5 text-[17px] leading-snug text-ink">{fact.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
