import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { RequestInformationForm } from '@/components/forms/RequestInformationForm';
import { PageHero } from '@/components/ui/PageHero';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { CONCIERGE_SERVICES, PRIVATE_OFFICE_HERO, PRIVATE_OFFICE_NAME } from '@/lib/concierge';
import { SITE } from '@/lib/constants';
import { imageSrcSet, imageUrl } from '@/lib/images';

export const metadata: Metadata = {
  title: `${PRIVATE_OFFICE_NAME}: Charter, Sourcing, Education, FX & Residency`,
  description:
    'One desk for everything around the purchase: private jet and yacht charter, bespoke asset sourcing, Swiss finishing schools, Executive MBAs, FX transfers, golden visas and specialist insurance.',
  alternates: { canonical: '/concierge' },
};

/** Options for "Area of interest" on the general Private Office enquiry. */
const AREAS = [...CONCIERGE_SERVICES.map((service) => service.navLabel), 'Something else'];

export default function PrivateOfficePage() {
  return (
    <>
      <PageHero
        image={PRIVATE_OFFICE_HERO}
        label="Arranged by one desk"
        title={PRIVATE_OFFICE_NAME}
        subtitle="Travel to the viewing, move the funds, insure the asset, settle the family. Tell us what you need and a specialist replies personally."
        size="medium"
      >
        <a href="#services" className="btn btn-outline-light">
          The services
        </a>
        <a href="#request-information" className="btn btn-primary">
          Request information
        </a>
      </PageHero>

      <section id="services" aria-labelledby="services-heading" className="container-rl scroll-mt-28 py-16 md:py-24">
        <SectionTitle
          id="services-heading"
          label="Services"
          title={PRIVATE_OFFICE_NAME}
          display="Everything around the purchase"
          intro="RequestLuxury is an introducer: regulated services are provided by the authorised specialist we introduce you to, under their own terms."
          align="center"
        />
        <ul className="mt-14 grid gap-x-8 gap-y-14 sm:grid-cols-2 lg:grid-cols-3">
          {CONCIERGE_SERVICES.map((service) => (
            <li key={service.slug}>
              <Link href={`/concierge/${service.slug}`} className="group flex h-full flex-col">
                <div className="aspect-[4/3] overflow-hidden bg-night-raised">
                  <img
                    src={imageUrl(service.image, 800)}
                    srcSet={imageSrcSet(service.image, [480, 800, 1200])}
                    sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    alt=""
                    loading="lazy"
                    decoding="async"
                    className="h-full w-full object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.04] motion-reduce:transform-none"
                  />
                </div>
                <p className="title-caps mt-6 text-[11px] text-slate">{service.eyebrow}</p>
                <h3 className="mt-2 font-serif text-[1.75rem] leading-tight text-ink transition-colors group-hover:text-burgundy">{service.title}</h3>
                <p className="mt-3 flex-1 text-sm leading-relaxed text-slate">{service.summary}</p>
                <span className="link-arrow mt-5">
                  Enquire
                  <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-1 rtl:rotate-180" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="membership-line" className="border-t border-line">
        <div className="container-rl flex flex-col items-start gap-5 py-12 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 id="membership-line" className="title-caps text-sm text-ink">
              Membership
            </h2>
            <p className="mt-2 max-w-2xl text-[15px] leading-relaxed text-slate">
              Collector, Patron and Private: three ways to work more closely with the desk. A demonstration, not yet available.
            </p>
          </div>
          <Link href="/membership" className="link-arrow shrink-0">
            Discover membership
            <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 rtl:rotate-180" />
          </Link>
        </div>
      </section>

      <section id="request-information" aria-labelledby="request-heading" className="scroll-mt-28 border-t border-line">
        <div className="container-rl py-16 md:py-24">
          <SectionTitle
            id="request-heading"
            label="Not sure where to start?"
            title="Request information"
            intro="Tell us what you need in a sentence or two. One subject per request: a specialist replies personally, and nothing is booked or paid through this form."
          />
          <RequestInformationForm
            className="mt-10"
            service="private_office"
            source="private-office"
            interests={AREAS}
            aside={
              <>
                <p className="title-caps text-[11px] text-ink">Prefer email?</p>
                <p className="mt-3">
                  <a href={`mailto:${SITE.conciergeEmail}`} className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
                    {SITE.conciergeEmail}
                  </a>
                </p>
                <p className="mt-6 title-caps text-[11px] text-ink">How the desk works</p>
                <p className="mt-3">
                  We listen first, then introduce you to the right specialist. Regulated services are provided by the authorised firm, under its own terms.
                </p>
              </>
            }
          />
        </div>
      </section>
    </>
  );
}
