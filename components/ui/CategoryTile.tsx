import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { imageSrcSet, imageUrl } from '@/lib/images';

/**
 * CategoryTile: an image tile with a caption, for "Featured categories" style grids.
 * The whole tile is one link. Square corners; the image zooms slightly on hover (off with
 * reduced motion). Server-component friendly.
 *
 * Props
 *   href        string              destination
 *   image       string              image URL (images.unsplash.com or Cloudinary)
 *   title       ReactNode           category name (uppercase thin title)
 *   caption?    ReactNode           one short line under the title
 *   badge?      ReactNode           e.g. <DemoBadge tone="on-image" /> in the top corner
 *   imageAlt?   string              default '' (the title already names the tile)
 *   aspect?     string              Tailwind aspect class, default 'aspect-[4/5]'
 *   variant?    'below' | 'overlay' caption under the image (default) or over a dark gradient
 *   sizes?      string              <img sizes>, default for a 3-4 column grid
 *   className?  string
 */
export function CategoryTile({
  href,
  image,
  title,
  caption,
  badge,
  imageAlt = '',
  aspect = 'aspect-[4/5]',
  variant = 'below',
  sizes = '(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw',
  className = '',
}: {
  href: string;
  image: string;
  title: ReactNode;
  caption?: ReactNode;
  badge?: ReactNode;
  imageAlt?: string;
  aspect?: string;
  variant?: 'below' | 'overlay';
  sizes?: string;
  className?: string;
}) {
  const overlay = variant === 'overlay';
  return (
    <Link href={href} className={`group block ${className}`.trim()}>
      <div className={`relative ${aspect} overflow-hidden bg-mist`}>
        <img
          src={imageUrl(image, 900)}
          srcSet={imageSrcSet(image, [480, 720, 960, 1280])}
          sizes={sizes}
          alt={imageAlt}
          loading="lazy"
          decoding="async"
          className="h-full w-full object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04] motion-reduce:transform-none"
        />
        {badge && <div className="absolute start-3 top-3">{badge}</div>}
        {overlay && (
          <>
            <span aria-hidden="true" className="absolute inset-0 bg-gradient-to-t from-night/85 via-night/25 to-transparent" />
            <span className="absolute inset-x-0 bottom-0 p-6 text-white">
              <span className="title-caps block text-lg">{title}</span>
              {caption && <span className="mt-1.5 block text-sm text-white/80">{caption}</span>}
            </span>
          </>
        )}
      </div>
      {!overlay && (
        <div className="mt-4 flex items-start justify-between gap-4">
          <div>
            <span className="title-caps block text-[15px] text-ink transition-colors group-hover:text-burgundy">{title}</span>
            {caption && <span className="mt-1 block text-sm leading-relaxed text-slate">{caption}</span>}
          </div>
          <ArrowRight aria-hidden="true" className="mt-1 h-4 w-4 shrink-0 text-burgundy transition-transform group-hover:translate-x-1 rtl:rotate-180 rtl:group-hover:-translate-x-1" />
        </div>
      )}
    </Link>
  );
}
