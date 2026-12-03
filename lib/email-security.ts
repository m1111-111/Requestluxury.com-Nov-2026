import { SITE } from './constants';
import { adminEmail, type EmailMessage } from './email';
import { escapeHtml } from './format';

function londonTime(at: Date): string {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZoneName: 'short',
  }).format(at);
}

/** Where security notices go: ADMIN_EMAIL and the concierge address, once each. */
export function securityRecipients(): string[] {
  return Array.from(new Set([adminEmail(), SITE.conciergeEmail].map((value) => value.trim().toLowerCase()).filter(Boolean)));
}

/**
 * Sent when an authenticator is verified for the first time on an admin account, so
 * the account owner notices a factor they did not add.
 */
export function mfaFactorAddedEmail(p: { adminEmail: string; at: Date }): EmailMessage {
  const when = londonTime(p.at);
  const subject = 'Security notice: an authenticator was added to an admin account';
  const lines = [
    `An authenticator app was added to the RequestLuxury admin account ${p.adminEmail} at ${when}.`,
    'If you added it, there is nothing more to do.',
    'If you did not, treat the admin password as known to someone else: in Supabase, open Authentication, then Users, remove the factor from this account, change the password and sign in again to add your own authenticator.',
    'Check the account’s factors in Supabase after every notice like this one.',
  ];
  const html = `<!doctype html>
<html lang="en">
<body style="margin:0;padding:24px;background:#FFFFFF;font-family:Helvetica,Arial,sans-serif;color:#0E1220;">
<div style="max-width:600px;margin:0 auto;background:#ffffff;border:1px solid #E3E3E8;padding:28px;">
<h1 style="margin:0 0 16px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:22px;color:#0E1220;">${escapeHtml(subject)}</h1>
${lines.map((line) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;">${escapeHtml(line)}</p>`).join('\n')}
</div>
</body>
</html>`;
  return {
    to: securityRecipients(),
    subject,
    html,
    text: lines.join('\n\n'),
    template: 'mfa_factor_added',
  };
}
