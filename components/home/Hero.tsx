import { SectionLabel } from '@/components/ui/SectionLabel';
import { T } from '@/components/ui/T';
import { imageSrcSet, imageUrl } from '@/lib/images';
import { CommandBar } from './CommandBar';
import { HowItWorksButton } from './HowItWorksButton';
import { HERO_CAPTION, HERO_IMAGE, HERO_SUBTITLE } from './home-content';

/**
 * Home hero: a full-bleed photograph (or the brand film as a muted loop) with a centred serif
 * headline, a short subline, the search bar and a caption naming the photograph as a demonstration
 * listing. It follows the PageHero design (components/ui/PageHero.tsx) and adds the optional video,
 * which PageHero does not support:
 *   NEXT_PUBLIC_HERO_VIDEO       muted background loop (or public/videos/requestluxury-hero.mp4)
 *   NEXT_PUBLIC_EXPLAINER_VIDEO  "Watch the film" button (or public/videos/requestluxury-explainer.mp4)
 * Leaves room at the bottom for the FactCard that overlaps it (see app/(site)/page.tsx).
 */
export function Hero() {
  const heroVideo = process.env.NEXT_PUBLIC_HERO_VIDEO || '';
  const explainerVideo = process.env.NEXT_PUBLIC_EXPLAINER_VIDEO || '';

  return (
    <section aria-labelledby="home-hero-title" className="relative isolate flex min-h-[86vh] flex-col overflow-hidden bg-night text-white">
      {heroVideo ? (
        <video
          aria-hidden="true"
          className="absolute inset-0 -z-20 h-full w-full object-cover"
          src={heroVideo}
          poster={imageUrl(HERO_IMAGE, 1600, 70)}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
        />
      ) : (
        <img
          alt=""
          src={imageUrl(HERO_IMAGE, 1600, 70)}
          srcSet={imageSrcSet(HERO_IMAGE, [900, 1600, 2400])}
          sizes="100vw"
          loading="eager"
          fetchPriority="high"
          decoding="async"
          className="absolute inset-0 -z-20 h-full w-full object-cover"
        />
      )}
      {/* Darker than PageHero's veil: the photograph is bright and the search bar sits on it. */}
      <span aria-hidden="true" className="absolute inset-0 -z-10 bg-gradient-to-b from-night/65 via-night/40 to-night/80" />

      <div className="container-rl flex flex-1 flex-col justify-center pb-10 pt-20 md:pt-28">
        <div className="mx-auto max-w-4xl animate-fade-up text-center">
          <SectionLabel tone="on-image" className="mb-4">
            <T k="hero.eyebrow" />
          </SectionLabel>
          <h1 id="home-hero-title" className="display text-[2.6rem] sm:text-6xl lg:text-[4.75rem]">
            <T k="hero.title" />
          </h1>
          <p className="mx-auto mt-6 max-w-2xl text-base leading-relaxed text-white/85 md:text-lg">{HERO_SUBTITLE}</p>
          {explainerVideo && (
            <div className="mt-8 flex justify-center">
              <HowItWorksButton videoSrc={explainerVideo} />
            </div>
          )}
        </div>

        <div className="mx-auto mt-10 w-full max-w-5xl text-start md:mt-14">
          <CommandBar />
        </div>
      </div>

      <p className="container-rl pb-24 text-center text-[11px] uppercase tracking-[0.28em] text-white/80 md:pb-32 rtl:tracking-normal">{HERO_CAPTION}</p>
    </section>
  );
}
