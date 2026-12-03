import Link from 'next/link';
import { T } from '@/components/ui/T';
import { SITE } from '@/lib/constants';
import { FOOTER_COLUMNS } from '@/lib/navigation';
import { Logo } from './Logo';

/**
 * Site footer on the night background (theme-night), with the four columns of
 * docs/REDESIGN_DEC2026_SPEC.md section 3. No newsletter line: there is no working route for one.
 */
export function Footer() {
  const year = new Date().getUTCFullYear();
  const link = 'inline-flex min-h-9 items-center text-sm text-slate transition-colors hover:text-ink';
  return (
    <footer className="theme-night no-print border-t border-line">
      <div className="container-rl grid gap-12 py-16 md:grid-cols-2 md:py-20 lg:grid-cols-[1.3fr_1fr_1fr_1fr_1fr]">
        <div>
          <Logo compact />
          <p className="mt-6 max-w-xs text-sm leading-relaxed text-slate">
            <T k="footer.blurb" />
          </p>
          <a href={`mailto:${SITE.conciergeEmail}`} className="link-arrow mt-4 normal-case tracking-normal">
            {SITE.conciergeEmail}
          </a>
        </div>
        {FOOTER_COLUMNS.map((column) => (
          <nav key={column.heading} aria-labelledby={`footer-${column.heading.replace('.', '-')}`}>
            <h2 id={`footer-${column.heading.replace('.', '-')}`} className="title-caps mb-4 text-xs text-ink">
              <T k={column.heading} />
            </h2>
            <ul>
              {column.links.map((item) => (
                <li key={item.href}>
                  <Link href={item.href} className={link}>
                    <T k={item.key} />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      <div className="border-t border-line">
        <div className="container-rl flex flex-col gap-2 py-6 text-xs leading-relaxed text-slate md:flex-row md:items-center md:justify-between md:gap-8">
          <p className="shrink-0">
            © {year} RequestLuxury. <T k="footer.rights" />
          </p>
          <p className="md:text-end">
            <T k="footer.note" />
          </p>
        </div>
      </div>
    </footer>
  );
}
