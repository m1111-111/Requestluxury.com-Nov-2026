import type { LeadInput } from './leads';
import { cleanText, isEmail, toNumber } from './validation';

/**
 * Villas, chalets and cottages: enquiry only. One subject per enquiry (one property
 * type, one destination, one date range, one party), accommodation only, no price
 * taken and no extras, so the enquiry can never become a travel package.
 */
export const STAY_TYPES = ['villa', 'chalet', 'cottage'] as const;
export type StayType = (typeof STAY_TYPES)[number];

/** The only metadata keys a stay enquiry may carry. Identical to the database whitelist in leads_before_insert. */
export const STAY_METADATA_KEYS = [
  'stay_type',
  'destination',
  'arrival',
  'departure',
  'adults',
  'children',
  'budget_gbp_per_week',
  'flexible_dates',
  'source',
] as const;

export const STAY_LIMITS = {
  maxNights: 60,
  maxAdults: 30,
  maxChildren: 30,
  maxYearsAhead: 2,
  maxBudgetGbpPerWeek: 10_000_000,
} as const;

/** Shown on /stays and in the stay enquiry confirmation email. */
export const STAY_ENQUIRY_NOTICE =
  'This is an enquiry, not a booking. Nothing is reserved until the operator confirms it in writing. RequestLuxury does not take payment for stays.';

/** The confirmation on /stays: the reference and the notice, never a "Protected until" date. */
export const STAY_SUCCESS_COPY = {
  title: 'Thank you. We have received your stay enquiry.',
  note: STAY_ENQUIRY_NOTICE,
  showProtection: false,
} as const;

/** Same message as the database refuses with, for any attempt to add a second subject. */
export const ONE_STAY_ONLY = 'A stay enquiry covers one property and one stay only.';

export type ParsedStayEnquiry = { ok: true; input: LeadInput } | { ok: false; error: string };

const DAY_MS = 86_400_000;
const TRUE_WORDS = new Set(['yes', 'true', 'on']);

/** A calendar date 'YYYY-MM-DD' as UTC midnight milliseconds, or null. */
function parseDate(value: unknown): number | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const time = Date.parse(`${value}T00:00:00Z`);
  if (Number.isNaN(time) || new Date(time).toISOString().slice(0, 10) !== value) return null;
  return time;
}

/** A whole number from a form value ('3' or 3), or null when absent, or NaN when invalid. */
function parseCount(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  const number = typeof value === 'number' ? value : typeof value === 'string' && /^\s*\d+\s*$/.test(value) ? Number(value) : Number.NaN;
  return Number.isInteger(number) ? number : Number.NaN;
}

/**
 * Validates a stay enquiry from /api/stays/enquiry. Accepts the form's display values
 * ('Chalet', 'Yes') as well as the stored ones. Any metadata key outside
 * STAY_METADATA_KEYS (flights, transfers, ski passes, cars, payments…) is refused.
 */
export function parseStayEnquiry(body: Record<string, unknown>, today: Date = new Date()): ParsedStayEnquiry {
  if (body.lead_type !== undefined && body.lead_type !== 'stay_enquiry') return { ok: false, error: 'Please use the stays enquiry form.' };
  if (body.listing_id !== undefined && body.listing_id !== null && body.listing_id !== '') return { ok: false, error: ONE_STAY_ONLY };

  const name = cleanText(body.name, 160);
  const email = cleanText(body.email, 320).toLowerCase();
  if (name.length < 2) return { ok: false, error: 'Please enter your name.' };
  if (!isEmail(email)) return { ok: false, error: 'Please enter a valid email address.' };

  const raw = body.metadata;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'Please tell us about the stay you have in mind.' };
  const metadata = raw as Record<string, unknown>;
  const allowed = new Set<string>(STAY_METADATA_KEYS);
  if (Object.keys(metadata).some((key) => !allowed.has(key))) return { ok: false, error: ONE_STAY_ONLY };

  const stayType = typeof metadata.stay_type === 'string' ? metadata.stay_type.trim().toLowerCase() : '';
  if (!(STAY_TYPES as readonly string[]).includes(stayType)) return { ok: false, error: 'Please choose a villa, a chalet or a cottage.' };

  const destination = cleanText(metadata.destination, 300);
  if (destination.length < 2 || destination.length > 120) return { ok: false, error: 'Please enter a destination (up to 120 characters).' };

  const arrival = parseDate(metadata.arrival);
  const departure = parseDate(metadata.departure);
  if (arrival === null || departure === null) return { ok: false, error: 'Please enter your arrival and departure dates.' };
  const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const latestArrival = Date.UTC(today.getUTCFullYear() + STAY_LIMITS.maxYearsAhead, today.getUTCMonth(), today.getUTCDate());
  if (arrival < todayUtc) return { ok: false, error: 'The arrival date has already passed.' };
  if (arrival > latestArrival) return { ok: false, error: `Please choose an arrival date within ${STAY_LIMITS.maxYearsAhead} years.` };
  if (departure <= arrival) return { ok: false, error: 'The departure date must be after the arrival date.' };
  if ((departure - arrival) / DAY_MS > STAY_LIMITS.maxNights) {
    return { ok: false, error: `A stay enquiry can cover up to ${STAY_LIMITS.maxNights} nights.` };
  }

  const adults = parseCount(metadata.adults);
  if (adults === null || Number.isNaN(adults) || adults < 1 || adults > STAY_LIMITS.maxAdults) {
    return { ok: false, error: `Please enter between 1 and ${STAY_LIMITS.maxAdults} adults.` };
  }
  const children = parseCount(metadata.children) ?? 0;
  if (Number.isNaN(children) || children < 0 || children > STAY_LIMITS.maxChildren) {
    return { ok: false, error: `Please enter between 0 and ${STAY_LIMITS.maxChildren} children.` };
  }

  let budget: number | null = null;
  if (metadata.budget_gbp_per_week !== undefined && metadata.budget_gbp_per_week !== null && metadata.budget_gbp_per_week !== '') {
    budget = toNumber(metadata.budget_gbp_per_week);
    if (budget === null || budget < 0 || budget > STAY_LIMITS.maxBudgetGbpPerWeek) {
      return { ok: false, error: 'Please enter a weekly budget in pounds, or leave it blank.' };
    }
    budget = Math.round(budget);
  }

  const flexibleRaw = metadata.flexible_dates;
  const flexible = flexibleRaw === true || (typeof flexibleRaw === 'string' && TRUE_WORDS.has(flexibleRaw.trim().toLowerCase()));

  const stayMetadata: Record<string, string | number | boolean> = {
    stay_type: stayType,
    destination,
    arrival: new Date(arrival).toISOString().slice(0, 10),
    departure: new Date(departure).toISOString().slice(0, 10),
    adults,
    children,
    ...(budget !== null ? { budget_gbp_per_week: budget } : {}),
    flexible_dates: flexible,
    source: 'stays',
  };

  return {
    ok: true,
    input: {
      leadType: 'stay_enquiry',
      name,
      email,
      phone: cleanText(body.phone, 40),
      message: cleanText(body.message, 5000),
      listingId: null,
      metadata: stayMetadata,
    },
  };
}
