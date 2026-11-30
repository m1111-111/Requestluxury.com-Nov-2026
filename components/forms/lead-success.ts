import { formatDate } from '@/lib/format';
import type { LeadReceipt } from '@/types';

/** Optional wording for the confirmation a LeadForm shows once a request is sent. */
export interface LeadSuccessCopy {
  title?: string;
  /** A line shown under the reference, for example the stays notice. */
  note?: string;
  /** "Protected until …" is the introduction-protection date; off for stays, which protect nothing. */
  showProtection?: boolean;
}

export interface LeadSuccessView {
  title: string;
  note: string | null;
  rows: Array<{ label: string; value: string }>;
}

/** What the confirmation box shows: the title, the reference and, unless switched off, the protection date. */
export function leadSuccessView(
  receipt: Pick<LeadReceipt, 'reference' | 'protection_expires_at'>,
  copy: LeadSuccessCopy | undefined,
  labels: { thanks: string; reference: string },
): LeadSuccessView {
  const rows = [{ label: labels.reference, value: receipt.reference }];
  if (copy?.showProtection !== false && receipt.protection_expires_at) {
    rows.push({ label: 'Protected until', value: formatDate(receipt.protection_expires_at) });
  }
  return { title: copy?.title ?? labels.thanks, note: copy?.note ?? null, rows };
}
