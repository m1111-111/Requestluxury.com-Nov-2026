import Link from 'next/link';
import type { ReactNode } from 'react';
import type { ConciergeField } from '@/lib/concierge';
import { COUNTRY_NAMES } from '@/lib/countries';
import { LeadForm, type LeadFormLayoutItem, type LeadFormSlot } from './LeadForm';
import type { LeadSuccessCopy } from './lead-success';

/** The answers offered for "How did you hear about us?". */
export const HEARD_ABOUT_OPTIONS = ['Search engine', 'Social media', 'Press', 'Event', 'Recommendation', 'Partner', 'Other'] as const;

/**
 * RequestInformationForm: the standard "request information" enquiry used across the redesigned
 * pages (Private Office, stays, dining, experiences, membership and the vertical landing pages).
 * Built on LeadForm, so the honeypot, validation, remembered contact details, reference number and
 * confirmation are the same as every other enquiry. Enquiries only: it never takes a payment.
 * Server-component friendly (LeadForm is the client part).
 *
 * It posts lead_type 'concierge_service' to /api/leads with
 *   name      First name + " " + Last name (the single name the API expects)
 *   email, phone (required), message (Your query, optional)
 *   metadata  { service, source, country, city, interest, heard_about } plus any extraMetadata.
 *             No key is refused: only stay_enquiry has a metadata whitelist (leads_before_insert);
 *             lib/leads.ts keeps up to 20 keys, strings cut to 300 characters.
 *
 * Props
 *   service       string     what is being asked about, as in docs/REDESIGN_DEC2026_SPEC.md section 3:
 *                            'private_office', 'membership', 'experiences', 'dining', 'hotels'
 *   source        string     where the form sits, e.g. 'home', 'membership', 'dining:<slug>'
 *   interests     string[]   options for "Area of interest" (required when given; hidden when empty)
 *   interestLabel? string    default 'Area of interest'
 *   interestKey?  string     metadata key for that answer; default 'interest' (Membership: 'tier')
 *   extraMetadata? Record<string, string>  fixed keys for this page, e.g. { venue: slug }, { hotel: slug },
 *                            { experience: slug }; they cannot override service or source
 *   queryLabel?   string     default 'Your query (optional)'
 *   queryPlaceholder? string
 *   submitLabel?  string     default 'Request information'
 *   aside?        ReactNode  optional side panel (contact details, what happens next); beside the
 *                            form on large screens, under it on small ones
 *   tone?         'light' | 'dark'   'dark' puts the form (and aside) in the night theme
 *   success?      LeadSuccessCopy    replaces the confirmation wording
 *   listingId?    string | null      when the enquiry is about one listing
 *   idPrefix?     string     input id prefix; defaults to "rif-<service>" so two forms can share a page
 *   className?    string
 */
export interface RequestInformationFormProps {
  service: string;
  source: string;
  interests?: readonly string[];
  interestLabel?: string;
  interestKey?: string;
  extraMetadata?: Record<string, string>;
  queryLabel?: string;
  queryPlaceholder?: string;
  submitLabel?: string;
  aside?: ReactNode;
  tone?: 'light' | 'dark';
  success?: LeadSuccessCopy;
  listingId?: string | null;
  idPrefix?: string;
  className?: string;
}

export function RequestInformationForm({
  service,
  source,
  interests = [],
  interestLabel = 'Area of interest',
  interestKey = 'interest',
  extraMetadata = {},
  queryLabel = 'Your query (optional)',
  queryPlaceholder,
  submitLabel = 'Request information',
  aside,
  tone = 'light',
  success,
  listingId = null,
  idPrefix,
  className = '',
}: RequestInformationFormProps) {
  const fields: ConciergeField[] = [
    { name: 'country', label: 'Country', type: 'select', options: [...COUNTRY_NAMES], required: true },
    { name: 'city', label: 'City', type: 'text', required: true },
    ...(interests.length > 0 ? [{ name: interestKey, label: interestLabel, type: 'select' as const, options: [...interests], required: true }] : []),
    { name: 'heard_about', label: 'How did you hear about us?', type: 'select', options: [...HEARD_ABOUT_OPTIONS], required: true },
  ];

  const layout: Array<LeadFormSlot | LeadFormLayoutItem> = [
    'firstName',
    'lastName',
    'field:country',
    'field:city',
    'phone',
    'email',
    ...(interests.length > 0 ? [{ slot: `field:${interestKey}` as const, wide: true }] : []),
    'message',
    { slot: 'field:heard_about', wide: true },
  ];

  const consent = (
    <p>
      We use these details only to answer this request, as set out in our{' '}
      <Link href="/privacy" className="text-burgundy underline underline-offset-2 hover:text-burgundy-deep">
        Privacy Notice
      </Link>
      . We never sell them.
    </p>
  );

  const form = (
    <LeadForm
      leadType="concierge_service"
      listingId={listingId}
      fields={fields}
      metadata={{ ...extraMetadata, service, source }}
      layout={layout}
      phoneRequired
      messageLabel={queryLabel}
      messagePlaceholder={queryPlaceholder}
      submitLabel={submitLabel}
      consent={consent}
      success={success}
      tone={tone}
      idPrefix={idPrefix ?? `rif-${service.replace(/[^a-z0-9-]/gi, '-')}`}
    />
  );

  const theme = tone === 'dark' ? 'theme-night bg-transparent' : '';
  if (!aside) return <div className={`${theme} ${className}`.trim() || undefined}>{form}</div>;
  return (
    <div className={`grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] lg:gap-14 ${theme} ${className}`.trim()}>
      {form}
      <aside className="border-t border-line pt-8 text-sm leading-relaxed text-slate lg:border-s lg:border-t-0 lg:ps-10 lg:pt-0">{aside}</aside>
    </div>
  );
}
