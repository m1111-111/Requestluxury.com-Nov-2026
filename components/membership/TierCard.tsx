import { ArrowRight } from 'lucide-react';
import { DemoBadge } from '@/components/ui/DemoBadge';
import type { MembershipTier } from '@/lib/membership';

/**
 * TierCard: one membership tier on /membership. Square corners, hairline border, no shadow.
 * Every tier carries the "Demonstration Listing" badge (spec section 1). The last tier can be shown
 * in the night theme for contrast. Server component.
 *
 * Props
 *   tier        MembershipTier   from lib/membership.ts
 *   previous?   string           name of the tier before it, for "Everything in Collector, plus"
 *   night?      boolean          dark card (night theme)
 *   formHref?   string           anchor of the enquiry form, default '#request-information'
 */
export function TierCard({
  tier,
  previous,
  night = false,
  formHref = '#request-information',
}: {
  tier: MembershipTier;
  previous?: string;
  night?: boolean;
  formHref?: string;
}) {
  const headingId = `tier-${tier.slug}`;
  return (
    <article
      aria-labelledby={headingId}
      className={`flex h-full flex-col border p-7 md:p-9 ${night ? 'theme-night border-night-line bg-night text-pearl' : 'border-line bg-surface text-ink'}`}
    >
      <DemoBadge tone={night ? 'night' : 'light'} className="self-start" />
      <p className="title-caps mt-7 text-[11px] text-slate">{tier.terms}</p>
      <h3 id={headingId} className="display mt-3 text-5xl text-ink">
        {tier.name}
      </h3>
      <div className="rule mt-6" aria-hidden="true" />

      <dl className="mt-6 text-sm">
        <dt className="title-caps text-[11px] text-slate">Pricing</dt>
        <dd className="mt-1 font-serif text-2xl text-ink">{tier.pricing}</dd>
      </dl>

      <h4 className="title-caps mt-7 text-[11px] text-slate">Who it suits</h4>
      <p className="mt-2 text-[15px] leading-relaxed text-ink">{tier.whoItSuits}</p>

      <h4 className="title-caps mt-7 text-[11px] text-slate">What it includes</h4>
      {previous && <p className="mt-2 text-[15px] leading-relaxed text-slate">Everything in {previous}, plus:</p>}
      <ul className="mt-3 flex-1 space-y-2.5">
        {tier.adds.map((perk) => (
          <li key={perk} className="flex gap-3 text-[15px] leading-relaxed text-ink">
            <span aria-hidden="true" className="mt-[0.7em] h-px w-3 shrink-0 bg-burgundy" />
            <span>{perk}</span>
          </li>
        ))}
      </ul>

      <a href={formHref} className="link-arrow mt-9 self-start">
        Register interest in {tier.name}
        <ArrowRight aria-hidden="true" className="h-3.5 w-3.5 rtl:rotate-180" />
      </a>
    </article>
  );
}
