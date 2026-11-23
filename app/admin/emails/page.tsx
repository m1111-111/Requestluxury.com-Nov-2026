import { requireAdmin } from '@/lib/auth';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Email log' };

interface EmailLogRow {
  id: string;
  created_at: string;
  template: string;
  to_email: string;
  subject: string;
  status: 'sent' | 'logged_only' | 'failed' | 'skipped';
  error: string | null;
  related_type: string | null;
  related_id: string | null;
}

const STATUS_CHIP: Record<EmailLogRow['status'], string> = {
  sent: 'chip chip-green',
  logged_only: 'chip chip-gold',
  failed: 'chip chip-red',
  skipped: 'chip',
};

const STATUS_LABEL: Record<EmailLogRow['status'], string> = {
  sent: 'Sent',
  logged_only: 'Not sent (email not configured)',
  failed: 'Failed',
  skipped: 'Skipped',
};

/** The latest 200 emails the site tried to send. Message bodies are never stored. */
export default async function AdminEmailsPage() {
  const { supabase } = await requireAdmin('/admin/emails');
  const { data, error } = await supabase
    .from('email_log')
    .select('id,created_at,template,to_email,subject,status,error,related_type,related_id')
    .order('created_at', { ascending: false })
    .limit(200);
  const rows = (data ?? []) as EmailLogRow[];

  return (
    <>
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 font-serif text-4xl text-obsidian md:text-5xl">Email log</h1>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-stone">
        The latest 200 emails. Only the recipient, subject and outcome are kept (for 13 months), never the message itself.
      </p>

      <section className="mt-8 border border-sand bg-white">
        {error ? (
          <p className="px-6 py-8 text-sm text-red-800">The email log could not be read: {error.message}</p>
        ) : rows.length === 0 ? (
          <p className="px-6 py-8 text-sm text-stone">No emails recorded yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-rl">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Type</th>
                  <th>To</th>
                  <th>Subject</th>
                  <th>Outcome</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap">{formatDate(row.created_at, true)}</td>
                    <td className="whitespace-nowrap text-xs">{row.template.replace(/_/g, ' ')}</td>
                    <td className="break-all">{row.to_email}</td>
                    <td>{row.subject}</td>
                    <td>
                      <span className={STATUS_CHIP[row.status] ?? 'chip'}>{STATUS_LABEL[row.status] ?? row.status}</span>
                      {row.error && <p className="mt-1 max-w-xs break-words text-xs text-red-800">{row.error}</p>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
