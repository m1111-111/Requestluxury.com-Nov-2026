import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { RequestInformationForm } from '@/components/forms/RequestInformationForm';
import { Hero } from '@/components/home/Hero';
import { HomeSection } from '@/components/home/HomeSection';
import {
  HOME_CATEGORIES,
  HOME_FACTS,
  HOME_TRIPTYCH,
  MEMBERSHIP_TIERS,
  PRIVATE_OFFICE_IMAGE,
  REQUEST_INTERESTS,
  latestJournal,
} from '@/components/home/home-content';
import { ListingGrid } from '@/components/listings/ListingGrid';
import { SponsorBanner } from '@/components/sponsor/SponsorBanner';
import { CategoryTile } from '@/components/ui/CategoryTile';
import { FactCard } from '@/components/ui/FactCard';
import { ImageTextPanel } from '@/components/ui/ImageTextPanel';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { T } from '@/components/ui/T';
import { SITE } from '@/lib/constants';
import { getFeaturedListings, getLiveAuctions, getSponsorFor } from '@/lib/data';

export const revalidate = 120;

export const metadata = {
  alternates: { canonical: '/' },
};

const arrow = <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 rtl:rotate-180" />;

/**
 * Home (docs/REDESIGN_DEC2026_SPEC.md, in the order of docs/REDESIGN_DEC2026_GEMINI.md "Accepted" 4):
 * hero with search and the overlapping fact card; the six core categories; closing-soon auctions;
 * featured listings; the Private Office panel with one line on Membership; the Stays / Dining /
 * Experiences triptych and two Journal stories; the Request Information form.
 * The listing readers throw DataUnavailableError when the database does not answer, so the outage
 * page is shown (and the last good page kept) instead of an empty shop.
 */
export default async function HomePage() {
  const [featuredPool, auctions, sponsor] = await Promise.all([getFeaturedListings(9), getLiveAuctions(3), getSponsorFor('home')]);
  // A lot already shown under "Closing soon" is not repeated in the featured grid.
  const auctionIds = new Set(auctions.map((listing) => listing.id));
  const featured = featuredPool.filter((listing) => !auctionIds.has(listing.id)).slice(0, 6);
  const stories = latestJournal(2);

  const structuredData = {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'Organization', name: SITE.name, url: SITE.url, email: SITE.conciergeEmail, description: SITE.description },
      {
        '@type': 'WebSite',
        name: SITE.name,
        url: SITE.url,
        potentialAction: {
          '@type': 'SearchAction',
          target: `${SITE.url}/search?q={search_term_string}`,
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };

  const requestAside = (
    <div className="space-y-7">
      <div>
        <h3 className="title-caps text-[13px] text-ink">Prefer to write?</h3>
        <p className="mt-2">
          Email the Private Office at{' '}
          <a href={`mailto:${SITE.conciergeEmail}`} className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
            {SITE.conciergeEmail}
          </a>
          .
        </p>
        {SITE.whatsapp && (
          <a href={`https://wa.me/${SITE.whatsapp}`} target="_blank" rel="noopener noreferrer" className="btn btn-whatsapp mt-4">
            Message us on WhatsApp
          </a>
        )}
      </div>
      <div>
        <h3 className="title-caps text-[13px] text-ink">What happens next</h3>
        <p className="mt-2">You receive a reference as soon as you send the form. A specialist then replies personally, by email or telephone.</p>
      </div>
      <div>
        <h3 className="title-caps text-[13px] text-ink">Enquiries only</h3>
        <p className="mt-2">Nothing is booked or charged through this form. Please keep to one subject per enquiry.</p>
      </div>
    </div>
  );

  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
      <Hero />
      <div className="container-rl">
        <FactCard overlap facts={HOME_FACTS} />
      </div>

      <HomeSection labelledBy="home-categories" rule={false}>
        <SectionTitle
          id="home-categories"
          title="Featured categories"
          action={
            <Link href="/search" className="link-arrow">
              Search the marketplace
              {arrow}
            </Link>
          }
        />
        <div className="mt-10 grid gap-x-6 gap-y-12 sm:grid-cols-2 lg:grid-cols-3">
          {HOME_CATEGORIES.map((tile) => (
            <CategoryTile
              key={tile.href}
              href={tile.href}
              image={tile.image}
              title={<T k={tile.labelKey} />}
              caption={tile.caption}
              aspect="aspect-[3/2]"
              sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
            />
          ))}
        </div>
      </HomeSection>

      {auctions.length > 0 && (
        <HomeSection labelledBy="home-auctions">
          <SectionTitle
            id="home-auctions"
            title={<T k="section.auctions" />}
            intro="The soonest to close come first. A bid in the closing minutes extends the sale."
            action={
              <Link href="/auctions" className="link-arrow">
                <T k="section.view_all" />
                {arrow}
              </Link>
            }
          />
          <div className="mt-10">
            <ListingGrid listings={auctions} />
          </div>
        </HomeSection>
      )}

      {featured.length > 0 && (
        <HomeSection labelledBy="home-featured">
          <SectionTitle
            id="home-featured"
            title={<T k="section.featured" />}
            action={
              <Link href="/search" className="link-arrow">
                <T k="section.view_all" />
                {arrow}
              </Link>
            }
          />
          <div className="mt-10">
            <ListingGrid listings={featured} />
          </div>
        </HomeSection>
      )}

      {sponsor && (
        <div className="container-rl pb-16 md:pb-24">
          <SponsorBanner sponsor={sponsor} placement="home" />
        </div>
      )}

      <HomeSection labelledBy="home-private-office">
        <ImageTextPanel
          image={PRIVATE_OFFICE_IMAGE}
          imageAlt="A quiet study with a writing desk, a globe and a library ladder"
          label="Beyond the purchase"
          title={<span id="home-private-office">The Private Office</span>}
          aspect="aspect-[3/2]"
        >
          <p>
            One desk arranges what surrounds an acquisition: a private jet or yacht charter, the search for a particular piece, the currency
            transfer, the insurance and, where it applies, advice on residency.
          </p>
          <p>Every enquiry receives a reference straight away, and a specialist replies personally.</p>
          <Link href="/concierge" className="link-arrow">
            Discover the Private Office
            {arrow}
          </Link>
          <p className="border-t border-line pt-5">
            Membership comes in three tiers: {MEMBERSHIP_TIERS.slice(0, -1).join(', ')} and {MEMBERSHIP_TIERS[MEMBERSHIP_TIERS.length - 1]}. It is
            a demonstration and is not yet available.{' '}
            <Link href="/membership" className="link-arrow">
              Explore membership
              {arrow}
            </Link>
          </p>
        </ImageTextPanel>
      </HomeSection>

      <HomeSection labelledBy="home-stays">
        <SectionTitle id="home-stays" title="Stays, dining and experiences" intro="Introduced through independent partners, and arranged on enquiry." />
        <div className="mt-10 grid gap-x-6 gap-y-12 md:grid-cols-3">
          {HOME_TRIPTYCH.map((tile) => (
            <div key={tile.href}>
              <CategoryTile
                href={tile.href}
                image={tile.image}
                title={<T k={tile.labelKey} />}
                caption={tile.caption}
                aspect="aspect-[4/5]"
                sizes="(min-width: 768px) 33vw, 100vw"
              />
              {tile.href === '/dining' && (
                <Link href="/awards" className="link-arrow mt-1">
                  How we rate: the RequestLuxury Awards
                  {arrow}
                </Link>
              )}
            </div>
          ))}
        </div>
        <p className="mt-10 max-w-3xl text-sm leading-relaxed text-slate">
          RequestLuxury acts only as an introducer for stays, dining and experiences. Each one is supplied by an independent partner, who is
          responsible for it. We take enquiries, never payment.
        </p>
      </HomeSection>

      {stories.length > 0 && (
        <HomeSection labelledBy="home-journal">
          <SectionTitle
            id="home-journal"
            title={<T k="nav.journal" />}
            action={
              <Link href="/journal" className="link-arrow">
                All stories
                {arrow}
              </Link>
            }
          />
          <div className="mt-10 grid border-t border-line md:grid-cols-2 md:divide-x md:divide-line rtl:md:divide-x-reverse">
            {stories.map((story) => (
              <Link
                key={story.slug}
                href={`/journal/${story.slug}`}
                className="group block border-b border-line py-8 md:border-b-0 md:px-10 md:first:ps-0 md:last:pe-0"
              >
                {/* Plain metadata, not an italic label: the spec allows one italic label per section at most. */}
                <span className="block text-[11px] font-medium uppercase tracking-[0.18em] text-slate rtl:tracking-normal">{story.category}</span>
                <h3 className="display mt-3 text-3xl text-ink transition-colors group-hover:text-burgundy md:text-[2.1rem]">{story.title}</h3>
                <p className="mt-4 text-[15px] leading-relaxed text-slate">{story.excerpt}</p>
                <span className="link-arrow mt-4">
                  Read the story
                  {arrow}
                </span>
              </Link>
            ))}
          </div>
        </HomeSection>
      )}

      <HomeSection labelledBy="home-request">
        <SectionTitle
          id="home-request"
          label="Private Office"
          title="Request information"
          display="Tell us what you are looking for"
          intro="Leave your details and a specialist from the Private Office will reply personally."
        />
        <RequestInformationForm
          service="private_office"
          source="home"
          interests={REQUEST_INTERESTS}
          idPrefix="home-rif"
          aside={requestAside}
          className="mt-12"
        />
      </HomeSection>
    </>
  );
}
