import type { Metadata } from 'next';
import { Info } from 'lucide-react';
import { LeadForm } from '@/components/forms/LeadForm';
import type { ConciergeField } from '@/lib/concierge';
import { SITE } from '@/lib/constants';
import { STAY_ENQUIRY_NOTICE, STAY_SUCCESS_COPY } from '@/lib/stays';

const TITLE = 'Villas, chalets and cottages';
const DESCRIPTION =
  'Enquire about one villa, chalet or cottage stay. We pass your enquiry to a suitable operator, who confirms availability, sets the price and takes payment directly.';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: '/stays' },
  openGraph: { title: `${TITLE} · ${SITE.name}`, description: DESCRIPTION, url: `${SITE.url}/stays` },
};

/** One property type, one destination, one date range, one party: nothing else. */
const STAY_FIELDS: ConciergeField[] = [
  { name: 'stay_type', label: 'Property type', type: 'select', options: ['Villa', 'Chalet', 'Cottage'], required: true },
  { name: 'destination', label: 'Destination', type: 'text', placeholder: 'Town, resort or region', required: true },
  { name: 'arrival', label: 'Arrival', type: 'date', required: true },
  { name: 'departure', label: 'Departure', type: 'date', required: true },
  { name: 'adults', label: 'Adults', type: 'number', placeholder: '2', required: true },
  { name: 'children', label: 'Children', type: 'number', placeholder: '0' },
  { name: 'budget_gbp_per_week', label: 'Budget per week (GBP)', type: 'number', placeholder: 'Optional' },
  { name: 'flexible_dates', label: 'Flexible dates', type: 'select', options: ['No', 'Yes'] },
];

const KINDS = [
  {
    title: 'Villas',
    text: 'For a family or a group who want room to spread out and a place of their own. Tell us the area, how many bedrooms you need and anything that matters, such as a pool or being able to walk to a village.',
  },
  {
    title: 'Chalets',
    text: 'For a stay in the mountains, in winter or summer. Tell us the resort or valley, how many people are coming and the dates you have in mind.',
  },
  {
    title: 'Cottages',
    text: 'For a quieter stay in the countryside or by the coast. Tell us the area and who is coming, and mention anything else, such as a dog, in your message.',
  },
];

const STEPS = [
  'You tell us the one stay you want.',
  'We pass it to a suitable operator. If we cannot find one, we will tell you.',
  'The operator confirms availability, sends its own terms and takes payment directly.',
  'The operator may pay us a commission. The operator sets the price.',
];

export default function StaysPage() {
  return (
    <>
      <section className="bg-obsidian text-white">
        <div className="container-rl py-20 md:py-28">
          <p className="eyebrow eyebrow-light">Stays</p>
          <h1 className="display mt-5 max-w-4xl text-5xl md:text-7xl">{TITLE}</h1>
          <p className="mt-7 max-w-2xl text-base leading-relaxed text-white/75 md:text-lg">
            Tell us about the villa, chalet or cottage stay you have in mind. We pass your enquiry to an operator who can offer it, and the operator replies
            with availability and its own terms.
          </p>
        </div>
      </section>

      <section className="container-rl grid gap-12 py-16 md:py-24 lg:grid-cols-[minmax(0,1fr)_440px] lg:gap-16">
        <div>
          <div className="grid gap-px border border-sand bg-sand sm:grid-cols-3">
            {KINDS.map((kind) => (
              <div key={kind.title} className="bg-white p-6">
                <h2 className="font-serif text-2xl leading-tight text-obsidian">{kind.title}</h2>
                <p className="mt-3 text-sm leading-relaxed text-stone">{kind.text}</p>
              </div>
            ))}
          </div>

          <h2 className="mt-12 font-serif text-3xl text-obsidian">How a stay enquiry works</h2>
          <ol className="mt-5 grid max-w-2xl gap-3 text-[15px] leading-relaxed text-charcoal">
            {STEPS.map((step, index) => (
              <li key={step} className="flex gap-3">
                <span className="font-serif text-xl leading-6 text-gold-deep">{index + 1}.</span>
                <span>{step}</span>
              </li>
            ))}
          </ol>
          <p className="mt-6 max-w-2xl text-sm leading-relaxed text-stone">
            Each enquiry covers one property and one stay, and the accommodation only. Please arrange travel and anything else for your trip separately.
          </p>

          <div role="note" className="mt-8 flex max-w-2xl items-start gap-3 border border-gold/50 bg-ivory p-5">
            <Info aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-gold" />
            <p className="text-sm font-medium leading-relaxed text-charcoal">{STAY_ENQUIRY_NOTICE}</p>
          </div>
        </div>

        <aside className="lg:sticky lg:top-28 lg:self-start">
          <div className="border border-sand bg-white p-6 shadow-card md:p-8">
            <p className="eyebrow">Stay enquiry</p>
            <h2 className="mb-6 mt-2 font-serif text-3xl text-obsidian">Tell us about the stay</h2>
            <LeadForm
              leadType="stay_enquiry"
              endpoint="/api/stays/enquiry"
              fields={STAY_FIELDS}
              metadata={{ source: 'stays' }}
              success={STAY_SUCCESS_COPY}
              messageLabel="Anything else the operator should know"
              messagePlaceholder="For example, bedrooms needed, access needs or a dog coming with you"
              submitLabel="Send enquiry"
            />
          </div>
        </aside>
      </section>
    </>
  );
}
