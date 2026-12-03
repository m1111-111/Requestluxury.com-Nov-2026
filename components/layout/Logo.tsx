import Link from 'next/link';

/**
 * The REQUESTLUXURY wordmark: thin, widely spaced capitals, no emblem.
 *   tone      'dark' (default) uses the theme ink colour (navy-black by day, pearl in the night theme);
 *             'light' is plain white, for photographs and other fixed dark surfaces.
 *   compact   smaller size, for the admin sidebar and narrow bars.
 */
export function Logo({ tone = 'dark', compact = false, className = '' }: { tone?: 'dark' | 'light'; compact?: boolean; className?: string }) {
  const colour = tone === 'light' ? 'text-white' : 'text-ink';
  // Below 640px the size follows the screen width (3.2vw, 10.5-17px) so the wordmark never runs into
  // the menu, search and saved buttons, down to a 320px-wide phone.
  const size = compact
    ? 'text-[0.95rem] tracking-[0.34em] -me-[0.34em]'
    : 'text-[clamp(0.66rem,3.2vw,1.05rem)] tracking-[0.2em] -me-[0.2em] sm:text-[1.3rem] sm:tracking-[0.46em] sm:-me-[0.46em]';
  return (
    <Link
      href="/"
      aria-label="RequestLuxury home"
      className={`inline-flex min-h-11 items-center transition-opacity hover:opacity-75 ${colour} ${className}`.trim()}
    >
      <span dir="ltr" className={`font-sans font-light uppercase leading-none ${size}`}>
        RequestLuxury
      </span>
    </Link>
  );
}
