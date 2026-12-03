import type { ReactNode } from 'react';
import { imageSrcSet, imageUrl } from '@/lib/images';
import { SectionLabel } from './SectionLabel';

/**
 * PageHero: a full-bleed photograph with the page title over a soft night gradient.
 * The title is the page's <h1>. Colours are fixed (white on a darkened photo), so it reads the
 * same in the light and night themes. Server-component friendly.
 *
 * Props
 *   image            string                     background photo URL (images.unsplash.com or Cloudinary)
 *   imageAlt?        string                     default '' (decorative); describe it if it carries meaning
 *   title            ReactNode                  the <h1>
 *   titleStyle?      'display' | 'caps'         'display' (default): large Cormorant headline;
 *                                               'caps': thin, widely spaced capitals (maison style)
 *   label?           ReactNode                  small italic label above the title
 *   subtitle?        ReactNode                  one or two sentences under the title
 *   caption?         ReactNode                  small uppercase line at the foot of the hero
 *   children?        ReactNode                  actions under the subtitle (buttons, a search bar)
 *   align?           'center' | 'start'         default 'center'
 *   size?            'tall' | 'medium' | 'short'  min heights 82vh / 60vh / 42vh, default 'medium'
 *   reserveOverlap?  boolean                    extra bottom space for a <FactCard overlap> placed
 *                                               straight after the hero (default false)
 *   priority?        boolean                    load the photo eagerly (default true: heroes sit at the top)
 *   className?       string
 */
export function PageHero({
  image,
  imageAlt = '',
  title,
  titleStyle = 'display',
  label,
  subtitle,
  caption,
  children,
  align = 'center',
  size = 'medium',
  reserveOverlap = false,
  priority = true,
  className = '',
}: {
  image: string;
  imageAlt?: string;
  title: ReactNode;
  titleStyle?: 'display' | 'caps';
  label?: ReactNode;
  subtitle?: ReactNode;
  caption?: ReactNode;
  children?: ReactNode;
  align?: 'center' | 'start';
  size?: 'tall' | 'medium' | 'short';
  reserveOverlap?: boolean;
  priority?: boolean;
  className?: string;
}) {
  const height = size === 'tall' ? 'min-h-[82vh]' : size === 'short' ? 'min-h-[42vh]' : 'min-h-[60vh]';
  const centred = align === 'center';
  const titleClass =
    titleStyle === 'caps'
      ? 'font-sans text-3xl font-light uppercase tracking-[0.32em] sm:text-5xl rtl:tracking-normal'
      : 'display text-[2.6rem] sm:text-6xl lg:text-[4.75rem]';

  return (
    <section className={`relative isolate flex ${height} flex-col overflow-hidden bg-night text-white ${className}`.trim()}>
      <img
        src={imageUrl(image, 1600, 70)}
        srcSet={imageSrcSet(image, [900, 1600, 2400])}
        sizes="100vw"
        alt={imageAlt}
        loading={priority ? 'eager' : 'lazy'}
        fetchPriority={priority ? 'high' : undefined}
        decoding="async"
        className="absolute inset-0 -z-20 h-full w-full object-cover"
      />
      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-night/55 via-night/25 to-night/75" />

      <div
        className={`container-rl flex flex-1 flex-col justify-center py-20 md:py-28 ${centred ? 'items-center text-center' : 'items-start text-start'} ${
          reserveOverlap && !caption ? 'pb-28 md:pb-40' : ''
        }`}
      >
        <div className={`max-w-4xl animate-fade-up ${centred ? 'mx-auto' : ''}`}>
          {label && <SectionLabel tone="on-image" className="mb-4">{label}</SectionLabel>}
          <h1 className={titleClass}>{title}</h1>
          {subtitle && (
            <p className={`mt-6 max-w-2xl text-base leading-relaxed text-white/85 md:text-lg ${centred ? 'mx-auto' : ''}`}>{subtitle}</p>
          )}
          {children && <div className={`mt-9 flex flex-wrap gap-3 ${centred ? 'justify-center' : ''}`}>{children}</div>}
        </div>
      </div>

      {caption && (
        <p className={`container-rl text-[11px] uppercase tracking-[0.28em] text-white/75 rtl:tracking-normal ${centred ? 'text-center' : ''} ${reserveOverlap ? 'pb-24 md:pb-32' : 'pb-6'}`}>
          {caption}
        </p>
      )}
    </section>
  );
}
