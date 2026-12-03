import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowLeft, ArrowUpRight, ChevronRight } from 'lucide-react';
import { LeadForm } from '@/components/forms/LeadForm';
import { PageHero } from '@/components/ui/PageHero';
import { AFFILIATES, CONCIERGE_SERVICES, PRIVATE_OFFICE_NAME, getConciergeService } from '@/lib/concierge';
import { SITE } from '@/lib/constants';
import { imageUrl } from '@/lib/images';

interface PageProps {
  params: Promise<{ service: string }>;
}

export const dynamicParams = false;

export function generateStaticParams() {
  return CONCIERGE_SERVICES.map((service) => ({ service: service.slug }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { service: slug } = await params;
  const service = getConciergeService(slug);
  if (!service) return {};
  return {
    title: `${service.title} · ${PRIVATE_OFFICE_NAME}`,
    description: service.summary,
    alternates: { canonical: `/concierge/${service.slug}` },
    openGraph: {
      title: `${service.title} · ${SITE.name}`,
      description: service.summary,
      url: `${SITE.url}/concierge/${service.slug}`,
      images: [{ url: imageUrl(service.image, 1200), width: 1200, alt: service.title }],
    },
  };
}

export default async function ConciergeServicePage({ params }: PageProps) {
  const { service: slug } = await params;
  const service = getConciergeService(slug);
  if (!service) notFound();

  const partner =
    service.slug === 'private-jet-charter'
      ? { label: 'Compare aircraft on Villiers Jets', href: AFFILIATES.villiersJets }
      : service.slug === 'yacht-charter' && AFFILIATES.yachtCharter
        ? { label: 'Browse yachts with our charter partner', href: AFFILIATES.yachtCharter }
        : null;

  const onward = partner ? (
    <a href={partner.href} target="_blank" rel="sponsored noopener noreferrer" className="btn btn-primary w-full">
      {partner.label}
      <ArrowUpRight aria-hidden="true" className="h-4 w-4" />
    </a>
  ) : null;

  return (
    <>
      <nav aria-label="Breadcrumb" className="container-rl flex items-center gap-1.5 py-4 text-xs text-slate">
        <Link href="/concierge" className="hover:text-burgundy">
          {PRIVATE_OFFICE_NAME}
        </Link>
        <ChevronRight aria-hidden="true" className="h-3 w-3 rtl:rotate-180" />
        <span aria-current="page" className="text-ink">
          {service.navLabel}
        </span>
      </nav>

      <PageHero image={service.image} label={service.eyebrow} title={service.title} subtitle={service.summary} align="start" size="short" />

      <section className="container-rl grid gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-16">
        <div>
          <div className="prose-rl max-w-2xl text-[1.05rem]">
            {service.body.map((paragraph) => (
              <p key={paragraph.slice(0, 40)}>{paragraph}</p>
            ))}
          </div>
          <div className="mt-14 grid gap-10 sm:grid-cols-3 sm:gap-8">
            {service.highlights.map((highlight) => (
              <div key={highlight.title} className="border-t border-burgundy pt-5">
                <h2 className="font-serif text-2xl leading-tight text-ink">{highlight.title}</h2>
                <p className="mt-3 text-sm leading-relaxed text-slate">{highlight.text}</p>
              </div>
            ))}
          </div>
          {service.disclosure && <p className="mt-10 max-w-2xl border-t border-line pt-6 text-xs leading-relaxed text-slate">{service.disclosure}</p>}
          <Link href="/concierge" className="link-arrow mt-10">
            <ArrowLeft aria-hidden="true" className="h-3.5 w-3.5 rtl:rotate-180" />
            All {PRIVATE_OFFICE_NAME} services
          </Link>
        </div>

        <aside className="lg:sticky lg:top-28 lg:self-start">
          <div className="border border-line bg-surface p-6 md:p-8">
            <p className="eyebrow">Request this service</p>
            <h2 className="mb-6 mt-2 font-serif text-3xl text-ink">Tell us what you need</h2>
            <LeadForm
              leadType={service.leadType}
              fields={service.fields}
              metadata={{ service: service.slug, source: 'concierge-page' }}
              messageLabel={service.messageLabel}
              messagePlaceholder={service.messagePlaceholder}
              afterSuccess={onward}
            />
          </div>
        </aside>
      </section>
    </>
  );
}
