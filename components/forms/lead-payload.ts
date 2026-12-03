import type { ConciergeField } from '@/lib/concierge';
import type { LeadType } from '@/types';

export interface LeadPayloadInput {
  leadType: LeadType;
  listingId: string | null;
  /** The single name input, or First name and Last name when the form splits them. */
  name: string;
  firstName?: string;
  lastName?: string;
  splitName?: boolean;
  email: string;
  phone: string;
  message: string;
  /** The honeypot; people leave it empty. */
  website: string;
  /** Fixed metadata (source page, service and so on). */
  metadata: Record<string, string | number | boolean>;
  /** The extra questions and their typed answers. */
  fields: ConciergeField[];
  extra: Record<string, string>;
}

export interface LeadRequestBody {
  lead_type: LeadType;
  listing_id: string | null;
  name: string;
  email: string;
  phone: string;
  message: string;
  metadata: Record<string, string | number | boolean>;
  website: string;
}

/** The name sent to the API: First name and Last name joined by one space when the form splits them. */
export function leadFullName(input: Pick<LeadPayloadInput, 'name' | 'firstName' | 'lastName' | 'splitName'>): string {
  if (!input.splitName) return input.name;
  return `${(input.firstName ?? '').trim()} ${(input.lastName ?? '').trim()}`.trim();
}

/** The JSON a LeadForm posts: fixed metadata plus each answered question (numbers as numbers). */
export function leadRequestBody(input: LeadPayloadInput): LeadRequestBody {
  const answers: Record<string, string | number | boolean> = { ...input.metadata };
  for (const field of input.fields) {
    const value = (input.extra[field.name] ?? '').trim();
    if (value) answers[field.name] = field.type === 'number' && /^\d+(\.\d+)?$/.test(value) ? Number(value) : value;
  }
  return {
    lead_type: input.leadType,
    listing_id: input.listingId,
    name: leadFullName(input),
    email: input.email,
    phone: input.phone,
    message: input.message,
    metadata: answers,
    website: input.website,
  };
}
