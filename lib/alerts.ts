import { SITE } from './constants';
import { sendEmail } from './email';
import { escapeHtml } from './format';

/** At most one outage email per hour from each server instance. */
const ALERT_INTERVAL_MS = 60 * 60 * 1000;

let lastAlertAt: number | null = null;

/** Where outage alerts go: ALERT_EMAIL, else ADMIN_EMAIL, else the concierge address. */
export function alertEmail(): string {
  return process.env.ALERT_EMAIL || process.env.ADMIN_EMAIL || SITE.conciergeEmail;
}

/**
 * Emails the operator that the site check failed. Called only by /api/health when its
 * status is 'down', after the response is prepared; never from page rendering. Sends at
 * most one email per 60 minutes per server instance (a failed send may be retried by the
 * next check) and never throws. The template is 'ops_alert', which sendEmail does not
 * record in email_log, because the database is usually what is down. The external
 * monitor calling /api/health every 15 minutes remains the primary alert.
 */
export async function notifyOutage(scope: string, detail: string): Promise<void> {
  try {
    const now = Date.now();
    if (lastAlertAt !== null && now - lastAlertAt < ALERT_INTERVAL_MS) return;
    lastAlertAt = now;
    const at = new Date(now).toISOString();
    const subject = `RequestLuxury site check failed (${scope.slice(0, 40)})`;
    const lines = [
      `The site check at ${SITE.url}/api/health failed at ${at}.`,
      `What failed: ${detail.slice(0, 500)}`,
      'Visitors see "Temporarily unavailable" on pages that need the database. Check the Supabase project first (paused, down or out of quota), then the Vercel deployment.',
      'This alert is sent at most once an hour from each server.',
    ];
    const result = await sendEmail({
      to: alertEmail(),
      subject,
      html: lines.map((line) => `<p style="margin:0 0 12px;font-family:Helvetica,Arial,sans-serif;font-size:15px;">${escapeHtml(line)}</p>`).join(''),
      text: lines.join('\n\n'),
      template: 'ops_alert',
      related: { type: 'health', id: scope.slice(0, 120) },
    });
    // Nothing went out, so let the next check try again.
    if (!result.ok) lastAlertAt = null;
  } catch (error) {
    lastAlertAt = null;
    console.error(`[alerts] Could not send the outage alert: ${error instanceof Error ? error.message : 'unknown error'}`);
  }
}
