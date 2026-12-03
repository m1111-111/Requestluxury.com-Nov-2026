import type { ReactNode } from 'react';

/**
 * A home page section on the white page, in the printed-catalogue manner: no grey band, a 1px
 * hairline (the `line` token) above it inside the page width, and generous space.
 *
 * Props
 *   labelledBy  string     id of the section heading, for aria-labelledby
 *   rule?       boolean    hairline above the section (default true)
 *   children    ReactNode
 *   className?  string     extra classes on the inner block
 */
export function HomeSection({
  labelledBy,
  rule = true,
  children,
  className = '',
}: {
  labelledBy: string;
  rule?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={labelledBy} className="container-rl">
      <div className={`${rule ? 'border-t border-line' : ''} py-16 md:py-24 ${className}`.trim()}>{children}</div>
    </section>
  );
}
