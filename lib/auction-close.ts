import type { SupabaseClient } from '@supabase/supabase-js';
import type { ClosedLot, PendingNotice } from '@/types';
import { FEES } from './constants';
import type { EmailMessage, EmailResult } from './email';
import { auctionAdminSummaryEmail, auctionReserveNotMetEmail, auctionWonEmail } from './email-money';
import { buyerFeeVatRate } from './money';

export const CLOSE_AUCTIONS_JOB = 'close-auctions';
const LEASE_MINUTES = 10;
const NOTICE_BATCH = 50;

/**
 * The only source of the arguments for close_auction / close_due_auctions (cron, GET /api/bids and
 * checkout), so every close freezes the same premium, VAT rate and payment deadline.
 */
export function closeAuctionArgs(): { p_premium_rate: number; p_vat_rate: number; p_payment_days: number } {
  return { p_premium_rate: FEES.auctionPremiumRate, p_vat_rate: buyerFeeVatRate(), p_payment_days: FEES.auctionPaymentDays };
}

type Db = Pick<SupabaseClient, 'rpc'>;

export interface CloseAuctionsDeps {
  /** The service client itself, never a detached method. */
  db: Db;
  send: (m: EmailMessage) => Promise<EmailResult>;
  now?: () => Date;
}

export type CloseAuctionsResult = { closed: number; notified: number; released: number; pruned: unknown } | { skipped: 'busy' };

async function call<T>(db: Db, fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await db.rpc(fn, args);
  if (error) throw new Error(`${fn} failed: ${error.message}`);
  return data as T;
}

/** The winner email for a lot, or null when there is nothing to tell the winner (void, no bids, no address). */
function winnerMessage(lot: ClosedLot): EmailMessage | null {
  if (!lot.winner_email) return null;
  if (lot.outcome === 'sold') return auctionWonEmail(lot);
  if (lot.outcome === 'reserve_not_met') return auctionReserveNotMetEmail(lot);
  return null;
}

/**
 * The close-auctions job (spec 2.10): close every ended lot, send each winner email and one admin
 * summary exactly once (claimed before sending, released when the send fails so the next run
 * retries), release expired checkout holds and prune old operational rows. A run lock stops two
 * callers (Vercel's cron and the external 15-minute caller) from overlapping. Database errors are
 * thrown after the run is recorded; a failed email is recorded and retried by the next run.
 */
export async function runCloseAuctions(deps: CloseAuctionsDeps): Promise<CloseAuctionsResult> {
  const { db, send } = deps;
  const startedAt = (deps.now ?? (() => new Date()))();
  const runId = await call<number | null>(db, 'cron_try_begin', { p_job: CLOSE_AUCTIONS_JOB, p_lease_minutes: LEASE_MINUTES });
  if (runId === null || runId === undefined) return { skipped: 'busy' };

  let ok = false;
  let closed = 0;
  let notified = 0;
  let released = 0;
  let pruned: unknown = null;
  const problems: string[] = [];

  try {
    const closedLots = await call<ClosedLot[] | null>(db, 'close_due_auctions', { ...closeAuctionArgs() });
    closed = Array.isArray(closedLots) ? closedLots.length : 0;

    // Lists lots closed by this run and lots closed earlier by a bid page or checkout (lazy close).
    const notices = (await call<PendingNotice[] | null>(db, 'pending_auction_notifications', { p_limit: NOTICE_BATCH })) ?? [];

    for (const lot of notices.filter((notice) => notice.winner_notice_due)) {
      const message = winnerMessage(lot);
      // Claim even when there is nothing to send, so the lot is not listed again.
      const claimed = await call<boolean>(db, 'claim_notification', { p_target: 'auction_winner', p_id: lot.result_id });
      if (claimed !== true || !message) continue;
      const result = await send(message);
      if (result.ok) {
        notified += 1;
      } else {
        problems.push(`winner email for ${lot.result_id}: ${result.error ?? 'not sent'}`);
        await call<void>(db, 'release_notification', { p_target: 'auction_winner', p_id: lot.result_id });
      }
    }

    const adminLots: PendingNotice[] = [];
    for (const lot of notices.filter((notice) => notice.admin_notice_due)) {
      const claimed = await call<boolean>(db, 'claim_notification', { p_target: 'auction_admin', p_id: lot.result_id });
      if (claimed === true) adminLots.push(lot);
    }
    if (adminLots.length > 0) {
      const result = await send(auctionAdminSummaryEmail(adminLots));
      if (result.ok) {
        notified += 1;
      } else {
        problems.push(`admin summary: ${result.error ?? 'not sent'}`);
        for (const lot of adminLots) await call<void>(db, 'release_notification', { p_target: 'auction_admin', p_id: lot.result_id });
      }
    }

    released = Number((await call<number | null>(db, 'release_expired_holds')) ?? 0);
    pruned = await call<unknown>(db, 'prune_operational_data');
    ok = problems.length === 0;
    if (!ok) console.warn(`[cron] ${CLOSE_AUCTIONS_JOB}: ${problems.join('; ')}`);
    return { closed, notified, released, pruned };
  } catch (error) {
    problems.push(error instanceof Error ? error.message : String(error));
    throw error;
  } finally {
    const details = { closed, notified, released, pruned, problems: problems.slice(0, 20), started_at: startedAt.toISOString() };
    try {
      const { error } = await db.rpc('cron_finish', { p_run_id: runId, p_ok: ok, p_details: details });
      if (error) console.error(`[cron] cron_finish failed: ${error.message}`);
    } catch (error) {
      console.error(`[cron] cron_finish failed: ${error instanceof Error ? error.message : error}`);
    }
  }
}
