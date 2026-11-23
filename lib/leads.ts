import type { SupabaseClient } from '@supabase/supabase-js';
import type { LeadReceipt, LeadType } from '@/types';
import { LEAD_TYPES, SITE } from './constants';
import { leadConfirmationEmail, leadNotificationEmail, sendEmail, type LeadEmailContext } from './email';
import { getWriteClient } from './supabase/actor';
import { cleanText, isEmail, isUuid } from './validation';

export interface LeadInput {
  leadType: LeadType;
  name: string;
  email: string;
  phone: string;
  message: string;
  listingId: string | null;
  metadata: Record<string, string | number | boolean>;
}

export type ParsedLead = { ok: true; input: LeadInput } | { ok: false; error: string };

/** Validates and normalises a lead submitted by any public form. */
export function parseLeadInput(body: Record<string, unknown>): ParsedLead {
  const leadType = body.lead_type;
  if (typeof leadType !== 'string' || !LEAD_TYPES.includes(leadType as LeadType)) {
    return { ok: false, error: 'Unknown request type.' };
  }
  const name = cleanText(body.name, 160);
  const email = cleanText(body.email, 320).toLowerCase();
  if (name.length < 2) return { ok: false, error: 'Please enter your name.' };
  if (!isEmail(email)) return { ok: false, error: 'Please enter a valid email address.' };

  const listingId = isUuid(body.listing_id) ? body.listing_id : null;

  const metadata: Record<string, string | number | boolean> = {};
  if (body.metadata && typeof body.metadata === 'object' && !Array.isArray(body.metadata)) {
    for (const [key, value] of Object.entries(body.metadata as Record<string, unknown>).slice(0, 20)) {
      const safeKey = key.replace(/[^a-z0-9_]/gi, '').slice(0, 40);
      if (!safeKey) continue;
      if (typeof value === 'string') metadata[safeKey] = cleanText(value, 300);
      else if (typeof value === 'number' && Number.isFinite(value)) metadata[safeKey] = value;
      else if (typeof value === 'boolean') metadata[safeKey] = value;
    }
  }

  return {
    ok: true,
    input: {
      leadType: leadType as LeadType,
      name,
      email,
      phone: cleanText(body.phone, 40),
      message: cleanText(body.message, 5000),
      listingId,
      metadata,
    },
  };
}

export type LeadResult = { ok: true; receipt: LeadReceipt } | { ok: false; error: string; status: number };

export const TOO_MANY_REQUESTS = 'Too many requests. Please wait a moment and try again.';
export const SERVICE_UNAVAILABLE = 'Our enquiry service is briefly unavailable. Please try again in a few minutes.';

/** Database messages written for buyers (errcode 22023) that may be shown as they are. */
const BUYER_MESSAGES = ['This listing is not available', 'A stay enquiry covers one property and one stay only'];

interface DbErrorLike {
  code?: string | null;
  message?: string | null;
}

/** True when the database could not be reached or answered with a server error. */
export function isConnectionError(error: DbErrorLike | null | undefined, httpStatus?: number): boolean {
  if (typeof httpStatus === 'number' && httpStatus >= 500) return true;
  if (!error) return false;
  if (error.code && /^PGRST00[0-3]$/.test(error.code)) return true;
  const text = (error.message ?? '').toLowerCase();
  return text.includes('fetch failed') || text.includes('timeout') || text.includes('timed out') || text.includes('econnrefused');
}

/** Maps a create_lead() failure to the status and message the visitor sees. */
export function leadErrorResult(error: DbErrorLike | null | undefined, httpStatus?: number): { ok: false; error: string; status: number } {
  if (error?.code === 'PT429') return { ok: false, status: 429, error: TOO_MANY_REQUESTS };
  if (isConnectionError(error, httpStatus)) return { ok: false, status: 503, error: SERVICE_UNAVAILABLE };
  const message = (error?.message ?? '').trim();
  if (error?.code === '22023') {
    const known = BUYER_MESSAGES.find((text) => message.startsWith(text));
    return { ok: false, status: 400, error: known ? `${known}.` : 'Please check the details and try again.' };
  }
  if (message.toLowerCase().includes('not available')) {
    return { ok: false, status: 404, error: 'This listing is no longer available.' };
  }
  return { ok: false, status: 500, error: 'We could not register your request. Please try again or email ' + SITE.conciergeEmail + '.' };
}

/**
 * Registers the lead through the create_lead() database function, which assigns the
 * RL-YYYY-NNNNN reference, the dealer, the fee tier and the 12-month protection window.
 * Without a client it writes as the signed-in member, or through the service client
 * for an anonymous visitor (getWriteClient).
 */
export async function submitLead(input: LeadInput, client?: SupabaseClient | null): Promise<LeadResult> {
  const supabase = client ?? (await getWriteClient())?.client ?? null;
  if (!supabase) {
    return { ok: false, status: 503, error: 'Enquiries are not yet connected. Please email ' + SITE.conciergeEmail + '.' };
  }
  let response: { data: unknown; error: DbErrorLike | null; status?: number };
  try {
    response = await supabase.rpc('create_lead', {
      p_lead_type: input.leadType,
      p_buyer_name: input.name,
      p_buyer_email: input.email,
      p_buyer_phone: input.phone || null,
      p_message: input.message || null,
      p_listing_id: input.listingId,
      p_metadata: input.metadata,
    });
  } catch (error) {
    console.error(`[leads] create_lead could not be reached: ${error instanceof Error ? error.message : 'unknown error'}`);
    return { ok: false, status: 503, error: SERVICE_UNAVAILABLE };
  }
  const { data, error, status } = response;
  if (error || !data) {
    console.error(`[leads] create_lead failed: ${error?.code ?? ''} ${error?.message ?? 'no data returned'}`);
    return leadErrorResult(error, status);
  }
  return { ok: true, receipt: data as LeadReceipt };
}

/** Notifies the concierge desk and, unless suppressed, confirms to the buyer. */
export async function sendLeadEmails(
  receipt: LeadReceipt,
  context: LeadEmailContext,
  options: { confirmToBuyer?: boolean } = {},
): Promise<void> {
  const jobs = [sendEmail(leadNotificationEmail(receipt, context))];
  if (options.confirmToBuyer !== false) jobs.push(sendEmail(leadConfirmationEmail(receipt, context)));
  await Promise.allSettled(jobs);
}

/** Human-readable metadata rows for the notification email. */
export function metadataDetails(metadata: Record<string, string | number | boolean>): Array<[string, string]> {
  return Object.entries(metadata)
    .filter(([, value]) => value !== '' && value !== false)
    .map(([key, value]) => {
      const label = key.replace(/_/g, ' ');
      return [label.charAt(0).toUpperCase() + label.slice(1), String(value)] as [string, string];
    });
}
