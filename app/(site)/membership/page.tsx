import type { Metadata } from 'next';
import Link from 'next/link';
import { ComparisonTable } from '@/components/membership/ComparisonTable';
import { MembershipFaq } from '@/components/membership/MembershipFaq';
import { TierCard } from '@/components/membership/TierCard';
import { RequestInformationForm } from '@/components/forms/RequestInformationForm';
import { DemoNotice } from '@/components/ui/DemoNotice';
import { PageHero } from '@/components/ui/PageHero';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { SITE } from '@/lib/constants';
import {
  MEMBERSHIP_FAQ,
  MEMBERSHIP_FORM,
  MEMBERSHIP_HERO_IMAGE,
  MEMBERSHIP_NOTICE,
  MEMBERSHIP_TIER_NAMES,
  MEMBERSHIP_TIERS,
} from '@/lib/membership';
import { BLOCKED_ROBOTS, isIndexingAllowed } from '@/lib/seo';

export const metadata: Metadata = {
  title: 'Membership: Collector, Patron and Private',
  description:
    'Three ways to work with the RequestLuxury Private Office, from saved lists and auction alerts to a dedicated desk and off-market sourcing. A demonstration, not yet available.',
  alternates: { canonical: '/membership' },
  // Demonstration page (spec section 1): never indexed.
  robots: isIndexingAllowed() ? { index: false, follow: true } : BLOCKED_ROBOTS,
};

const STEPS = [
  { title: 'Tell us which tier interests you', text: 'Use the form below. One request, one subject: there is nothing to pay and nothing to sign.' },
  { title: 'A specialist replies personally', text: 'The Private Office writes back to explain how the tier would work for you and answer your questions.' },
  { title: 'Checks, explained first', text: 'Patron and Private involve checks before limits are agreed or introductions made. You see them before anything is agreed.' },
  { title: 'Membership opens at launch', text: 'Until then the tiers are a demonstration: nothing is charged, and no tier can be bought.' },
];

export default function MembershipPage() {
  return (
    <>
      <PageHero
        image={MEMBERSHIP_HERO_IMAGE}
        label="Membership"
        title="Closer to the market"
        subtitle="Three ways to work with the RequestLuxury Private Office, from alerts and saved lists to a dedicated desk and off-market sourcing."
        caption="A demonstration: membership is not yet available"
        size="medium"
      >
        <a href="#tiers" className="btn btn-outline-light">
          See the tiers
        </a>
        <a href="#request-information" className="btn btn-primary">
          Register interest
        </a>
      </PageHero>

      <div className="container-rl pt-10 md:pt-14">
        <DemoNotice className="mx-auto max-w-4xl">{MEMBERSHIP_NOTICE}</DemoNotice>
      </div>

      <section id="tiers" aria-labelledby="tiers-heading" className="container-rl scroll-mt-28 py-16 md:py-24">
        <SectionTitle
          id="tiers-heading"
          label="The tiers"
          title="Membership"
          display="Collector, Patron and Private"
          intro="Each tier includes everything in the tier before it. Collector is complimentary; Patron and Private terms are given on application. No figures are quoted because none are charged before launch."
          align="center"
        />
        <div className="mt-14 grid gap-6 lg:grid-cols-3">
          {MEMBERSHIP_TIERS.map((tier, position) => (
            <TierCard key={tier.slug} tier={tier} previous={position > 0 ? MEMBERSHIP_TIERS[position - 1].name : undefined} />
          ))}
        </div>
      </section>

      <section aria-labelledby="compare-heading" className="border-t border-line">
        <div className="container-rl py-16 md:py-24">
          <SectionTitle id="compare-heading" title="Compare the tiers" intro="What each tier includes, side by side." />
          <div className="mt-10">
            <ComparisonTable />
          </div>
        </div>
      </section>

      <section aria-labelledby="how-heading" className="border-t border-line">
        <div className="container-rl grid gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] lg:gap-20">
          <SectionTitle id="how-heading" label="Applying" title="How it would work" intro="An application is a conversation, not a checkout." />
          <ul className="border-t border-line">
            {STEPS.map((step) => (
              <li key={step.title} className="grid gap-2 border-b border-line py-6 md:grid-cols-[minmax(0,14rem)_minmax(0,1fr)] md:gap-8">
                <h3 className="font-serif text-2xl leading-snug text-ink">{step.title}</h3>
                <p className="text-[15px] leading-relaxed text-slate">{step.text}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section aria-labelledby="faq-heading" className="border-t border-line">
        <div className="container-rl py-16 md:py-24">
          <SectionTitle id="faq-heading" title="Questions" display="Before you apply" align="center" />
          <div className="mx-auto mt-12 max-w-4xl">
            <MembershipFaq items={MEMBERSHIP_FAQ} />
          </div>
        </div>
      </section>

      <section id="request-information" aria-labelledby="request-heading" className="scroll-mt-28 border-t border-line">
        <div className="container-rl py-16 md:py-24">
          <SectionTitle
            id="request-heading"
            label="Register interest"
            title="Request information"
            intro="Tell us which tier interests you. A specialist replies personally; nothing is charged and nothing is booked."
          />
          <RequestInformationForm
            className="mt-10"
            service={MEMBERSHIP_FORM.service}
            source={MEMBERSHIP_FORM.source}
            interestKey={MEMBERSHIP_FORM.interestKey}
            interestLabel={MEMBERSHIP_FORM.interestLabel}
            interests={MEMBERSHIP_TIER_NAMES}
            submitLabel="Register interest"
            queryPlaceholder="Anything you would like the desk to know, such as the categories you collect."
            aside={
              <>
                <p className="title-caps text-[11px] text-ink">What happens next</p>
                <p className="mt-3">A specialist from the Private Office replies personally. Membership is a demonstration and is not yet available, so no fees are taken and nothing is agreed by sending this form.</p>
                <p className="mt-5 title-caps text-[11px] text-ink">Prefer email?</p>
                <p className="mt-3">
                  <a href={`mailto:${SITE.conciergeEmail}`} className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
                    {SITE.conciergeEmail}
                  </a>
                </p>
                <p className="mt-5">
                  Looking for charter, sourcing or another service today?{' '}
                  <Link href="/concierge" className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
                    Visit the Private Office
                  </Link>
                  .
                </p>
              </>
            }
          />
        </div>
      </section>
    </>
  );
}
