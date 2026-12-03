import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';
import { imageSrcSet, imageUrl } from '@/lib/images';
import { SectionLabel } from './SectionLabel';

/**
 * ImageTextPanel: a white panel with an image on one side and text on the other
 * (the maison-page pattern). Stacks on small screens, image first. Server-component friendly.
 *
 * Props
 *   image        string                  image URL (images.unsplash.com or Cloudinary)
 *   imageAlt     string                  alt text; '' only if the image is purely decorative
 *   title        ReactNode               heading (uppercase thin title style)
 *   children?    ReactNode               body copy (paragraphs, lists)
 *   label?       ReactNode               small italic label above the title
 *   link?        { href: string; label: ReactNode; external?: boolean }
 *                                         text link with an arrow under the body
 *   imageSide?   'left' | 'right'        default 'left' (mirrors in right-to-left languages)
 *   headingAs?   'h2' | 'h3'             default 'h2'
 *   aspect?      string                  Tailwind aspect class for the image, default 'aspect-[4/3]'
 *   caption?     ReactNode               small caption under the image (e.g. "Demonstration image")
 *   className?   string
 */
export function ImageTextPanel({
  image,
  imageAlt,
  title,
  children,
  label,
  link,
  imageSide = 'left',
  headingAs: Heading = 'h2',
  aspect = 'aspect-[4/3]',
  caption,
  className = '',
}: {
  image: string;
  imageAlt: string;
  title: ReactNode;
  children?: ReactNode;
  label?: ReactNode;
  link?: { href: string; label: ReactNode; external?: boolean };
  imageSide?: 'left' | 'right';
  headingAs?: 'h2' | 'h3';
  aspect?: string;
  caption?: ReactNode;
  className?: string;
}) {
  const linkInner = (
    <>
      {link?.label}
      <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 rtl:rotate-180" />
    </>
  );
  return (
    <div className={`grid items-center gap-8 border border-line bg-surface md:grid-cols-2 md:gap-0 ${className}`.trim()}>
      <figure className={imageSide === 'right' ? 'md:order-2' : ''}>
        <div className={`${aspect} overflow-hidden bg-mist`}>
          <img
            src={imageUrl(image, 1200)}
            srcSet={imageSrcSet(image, [600, 900, 1200, 1600])}
            sizes="(min-width: 768px) 50vw, 100vw"
            alt={imageAlt}
            loading="lazy"
            decoding="async"
            className="h-full w-full object-cover"
          />
        </div>
        {caption && <figcaption className="px-6 pt-2 text-xs text-slate md:px-0">{caption}</figcaption>}
      </figure>
      <div className="px-6 pb-8 md:px-12 md:py-12 lg:px-16">
        {label && <SectionLabel className="mb-3">{label}</SectionLabel>}
        <Heading className="title-caps text-xl text-ink md:text-2xl">{title}</Heading>
        {children && <div className="mt-5 space-y-4 text-[15px] leading-relaxed text-slate md:text-base">{children}</div>}
        {link &&
          (link.external ? (
            <a href={link.href} target="_blank" rel="noopener noreferrer" className="link-arrow mt-6">
              {linkInner}
            </a>
          ) : (
            <Link href={link.href} className="link-arrow mt-6">
              {linkInner}
            </Link>
          ))}
      </div>
    </div>
  );
}
