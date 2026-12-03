import type { Metadata } from 'next';
import Link from 'next/link';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { formatDate } from '@/lib/format';
import { imageSrcSet, imageUrl } from '@/lib/images';
import { JOURNAL } from '@/lib/journal';

export const metadata: Metadata = {
  title: 'The Journal: Guides to Buying, Bidding & Owning',
  description: 'Plain-spoken guides from the RequestLuxury Private Office on private sales, auctions, fees and due diligence.',
  alternates: { canonical: '/journal' },
};

export default function JournalPage() {
  const [lead, ...rest] = JOURNAL;
  return (
    <>
      <header className="container-rl pb-12 pt-16 md:pb-16 md:pt-24">
        <SectionTitle as="h1" label="The Journal" title="Journal" display="Notes from the Private Office" align="center" />
      </header>

      <section aria-label="Latest article" className="container-rl">
        <Link href={`/journal/${lead.slug}`} className="group block">
          <div className="aspect-[4/3] overflow-hidden bg-night-raised md:aspect-[21/9]">
            <img
              src={imageUrl(lead.image, 1600)}
              srcSet={imageSrcSet(lead.image, [900, 1600, 2400])}
              sizes="100vw"
              alt=""
              fetchPriority="high"
              className="h-full w-full object-cover transition-transform duration-[1400ms] ease-out group-hover:scale-[1.03] motion-reduce:transform-none"
            />
          </div>
          <div className="mx-auto max-w-3xl pt-10 text-center">
            <p className="title-caps text-[11px] text-slate">
              {lead.category} · {lead.readMinutes} min read
            </p>
            <h2 className="display mt-4 text-4xl text-ink transition-colors group-hover:text-burgundy md:text-6xl">{lead.title}</h2>
            <p className="mx-auto mt-5 max-w-2xl text-base leading-relaxed text-slate md:text-[17px]">{lead.excerpt}</p>
            <p className="mt-6 text-xs text-slate">{formatDate(lead.publishedAt)}</p>
          </div>
        </Link>
      </section>

      {rest.length > 0 && (
        <section aria-labelledby="more-heading" className="container-rl mt-20 border-t border-line pb-20 pt-16 md:mt-24 md:pb-28">
          <h2 id="more-heading" className="title-caps text-center text-sm text-ink">
            More from the Journal
          </h2>
          <ul className="mt-12 grid gap-x-10 gap-y-16 md:grid-cols-2">
            {rest.map((article) => (
              <li key={article.slug}>
                <Link href={`/journal/${article.slug}`} className="group block">
                  <div className="aspect-[4/3] overflow-hidden bg-night-raised">
                    <img
                      src={imageUrl(article.image, 900)}
                      srcSet={imageSrcSet(article.image, [480, 900, 1400])}
                      sizes="(min-width: 768px) 50vw, 100vw"
                      alt=""
                      loading="lazy"
                      decoding="async"
                      className="h-full w-full object-cover transition-transform duration-[1400ms] ease-out group-hover:scale-[1.03] motion-reduce:transform-none"
                    />
                  </div>
                  <p className="title-caps mt-7 text-[11px] text-slate">
                    {article.category} · {article.readMinutes} min read
                  </p>
                  <h3 className="mt-3 font-serif text-3xl leading-tight text-ink transition-colors group-hover:text-burgundy">{article.title}</h3>
                  <p className="mt-3 text-[15px] leading-relaxed text-slate">{article.excerpt}</p>
                  <p className="mt-5 text-xs text-slate">{formatDate(article.publishedAt)}</p>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
