import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ChevronRight } from 'lucide-react';
import { PRIVATE_OFFICE_NAME } from '@/lib/concierge';
import { SITE } from '@/lib/constants';
import { formatDate } from '@/lib/format';
import { imageSrcSet, imageUrl } from '@/lib/images';
import { JOURNAL, getArticle, pullQuoteAfterSection } from '@/lib/journal';

interface PageProps {
  params: Promise<{ slug: string }>;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return JOURNAL.map((article) => ({ slug: article.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) return {};
  return {
    title: article.title,
    description: article.excerpt,
    alternates: { canonical: `/journal/${article.slug}` },
    openGraph: {
      type: 'article',
      title: `${article.title} · ${SITE.name}`,
      description: article.excerpt,
      url: `${SITE.url}/journal/${article.slug}`,
      publishedTime: article.publishedAt,
      images: [{ url: imageUrl(article.image, 1200), width: 1200, alt: article.title }],
    },
  };
}

export default async function ArticlePage({ params }: PageProps) {
  const { slug } = await params;
  const article = getArticle(slug);
  if (!article) notFound();

  const structuredData = {
    '@context': 'https://schema.org',
    '@type': 'Article',
    headline: article.title,
    description: article.excerpt,
    datePublished: article.publishedAt,
    image: imageUrl(article.image, 1200),
    author: { '@type': 'Organization', name: SITE.name },
    publisher: { '@type': 'Organization', name: SITE.name },
    mainEntityOfPage: `${SITE.url}/journal/${article.slug}`,
  };

  const quoteAfter = pullQuoteAfterSection(article);
  const next = JOURNAL[(JOURNAL.findIndex((item) => item.slug === article.slug) + 1) % JOURNAL.length];

  return (
    <article>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(structuredData).replace(/</g, '\\u003c') }} />
      <header className="container-rl max-w-4xl pt-10 text-center md:pt-14">
        <nav aria-label="Breadcrumb" className="flex items-center justify-center gap-1.5 text-xs text-slate">
          <Link href="/journal" className="hover:text-burgundy">
            Journal
          </Link>
          <ChevronRight aria-hidden="true" className="h-3 w-3 rtl:rotate-180" />
          <span aria-current="page">{article.category}</span>
        </nav>
        <h1 className="display mt-8 text-4xl text-ink md:text-6xl lg:text-7xl">{article.title}</h1>
        <p className="title-caps mt-6 text-[11px] text-slate">
          {formatDate(article.publishedAt)} · {article.readMinutes} min read · RequestLuxury {PRIVATE_OFFICE_NAME}
        </p>
      </header>

      <div className="container-rl mt-12 md:mt-16">
        <img
          src={imageUrl(article.image, 1600)}
          srcSet={imageSrcSet(article.image, [900, 1600, 2400])}
          sizes="100vw"
          alt=""
          fetchPriority="high"
          className="aspect-[4/3] w-full object-cover md:aspect-[21/9]"
        />
      </div>

      <div className="container-rl max-w-3xl py-12 text-[1.06rem] md:py-16">
        <p className="font-serif text-2xl leading-snug text-ink md:text-[1.75rem]">{article.excerpt}</p>
        {article.sections.map((section, index) => (
          <div key={section.heading ?? index}>
            <section className="prose-rl">
              {section.heading && <h2 className="font-serif text-ink">{section.heading}</h2>}
              {section.paragraphs.map((paragraph) => (
                <p key={paragraph.slice(0, 40)}>{paragraph}</p>
              ))}
            </section>
            {article.pullQuote && index === quoteAfter && (
              <figure className="my-14 border-y border-line py-12 text-center md:-mx-16">
                <div aria-hidden="true" className="rule mx-auto" />
                <blockquote className="mx-auto mt-8 max-w-2xl font-serif text-3xl font-light italic leading-snug text-burgundy md:text-[2.4rem]">
                  <p>&ldquo;{article.pullQuote}&rdquo;</p>
                </blockquote>
              </figure>
            )}
          </div>
        ))}
        <div className="mt-12 border-t border-line pt-8">
          <p className="text-sm text-slate">This article is general information, not legal, tax or financial advice.</p>
          <Link href="/contact" className="btn btn-primary mt-6">
            Ask the {PRIVATE_OFFICE_NAME}
          </Link>
        </div>
      </div>

      {next && next.slug !== article.slug && (
        <aside aria-labelledby="read-next" className="border-t border-line">
          <div className="container-rl py-16 text-center md:py-20">
            <h2 id="read-next" className="title-caps text-[11px] text-slate">
              Read next
            </h2>
            <Link href={`/journal/${next.slug}`} className="group mx-auto mt-5 block max-w-3xl">
              <span className="display block text-3xl text-ink transition-colors group-hover:text-burgundy md:text-5xl">{next.title}</span>
              <span className="mt-4 block text-[15px] leading-relaxed text-slate">{next.excerpt}</span>
            </Link>
          </div>
        </aside>
      )}
    </article>
  );
}
