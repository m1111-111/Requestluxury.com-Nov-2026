import type { Metadata } from 'next';
import Link from 'next/link';
import { Mail, MessageCircle } from 'lucide-react';
import { RequestInformationForm } from '@/components/forms/RequestInformationForm';
import { SectionTitle } from '@/components/ui/SectionTitle';
import { PRIVATE_OFFICE_NAME } from '@/lib/concierge';
import { SITE } from '@/lib/constants';

export const metadata: Metadata = {
  title: 'Contact the Private Office',
  description: 'Speak to the RequestLuxury Private Office about an asset, a charter, a bespoke search or a partnership.',
  alternates: { canonical: '/contact' },
};

/** Topics offered on the general enquiry; stored as metadata.topic, as before the redesign. */
const CONTACT_TOPICS = ['A listing', 'Bespoke sourcing', 'Charter', 'Selling with RequestLuxury', 'Sponsorship', 'Press', 'Something else'];

export default function ContactPage() {
  return (
    <section aria-labelledby="contact-heading" className="container-rl py-16 md:py-24">
      <SectionTitle
        as="h1"
        id="contact-heading"
        label={PRIVATE_OFFICE_NAME}
        title="Contact"
        display="How can we help?"
        intro="Ask about a listing, brief us on something you want found, or talk to us about listing your inventory. A specialist replies personally."
      />

      <div className="mt-12 border-t border-line pt-12">
        <RequestInformationForm
          service="general-enquiry"
          source="contact-page"
          interests={CONTACT_TOPICS}
          interestKey="topic"
          interestLabel="Topic"
          queryLabel="Your message"
          queryPlaceholder="A sentence or two is enough. If it is about a listing, include its title or reference."
          submitLabel="Send message"
          aside={
            <>
              <p className="title-caps text-[11px] text-ink">Write to us</p>
              <ul className="mt-5 space-y-5">
                <li className="flex items-center gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-burgundy/50">
                    <Mail aria-hidden="true" className="h-5 w-5 text-burgundy" strokeWidth={1.5} />
                  </span>
                  <span>
                    <span className="block text-xs uppercase tracking-[0.14em] text-slate">Email</span>
                    <a href={`mailto:${SITE.conciergeEmail}`} className="text-[15px] font-medium text-ink hover:text-burgundy">
                      {SITE.conciergeEmail}
                    </a>
                  </span>
                </li>
                {SITE.whatsapp && (
                  <li className="flex items-center gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center border border-burgundy/50">
                      <MessageCircle aria-hidden="true" className="h-5 w-5 text-burgundy" strokeWidth={1.5} />
                    </span>
                    <span>
                      <span className="block text-xs uppercase tracking-[0.14em] text-slate">WhatsApp</span>
                      <a href={`https://wa.me/${SITE.whatsapp}`} target="_blank" rel="noopener noreferrer" className="text-[15px] font-medium text-ink hover:text-burgundy">
                        Message the Private Office
                      </a>
                    </span>
                  </li>
                )}
              </ul>
              <p className="mt-8 title-caps text-[11px] text-ink">Selling with us?</p>
              <p className="mt-3">
                Dealers and agencies can apply directly on{' '}
                <Link href="/sell-with-us#apply" className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
                  Sell With Us
                </Link>
                .
              </p>
            </>
          }
        />
      </div>
    </section>
  );
}
