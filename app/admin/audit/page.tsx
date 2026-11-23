import { requireAdmin } from '@/lib/auth';
import { formatDate } from '@/lib/format';

export const metadata = { title: 'Audit log' };

interface AuditRow {
  id: number;
  created_at: string;
  actor_email: string | null;
  actor_role: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  details: Record<string, unknown> | null;
}

function summary(details: Record<string, unknown> | null): string {
  if (!details) return '';
  const changed = Array.isArray(details.changed) ? (details.changed as unknown[]).map(String) : [];
  if (changed.length > 0) return `Changed: ${changed.join(', ')}`;
  const text = JSON.stringify(details);
  return text === '{}' ? '' : text.slice(0, 300);
}

/** The latest 200 audit entries: admin changes, payment and result changes, role changes. */
export default async function AdminAuditPage() {
  const { supabase } = await requireAdmin('/admin/audit');
  const { data, error } = await supabase
    .from('audit_log')
    .select('id,created_at,actor_email,actor_role,action,target_type,target_id,details')
    .order('created_at', { ascending: false })
    .limit(200);
  const rows = (data ?? []) as AuditRow[];

  return (
    <>
      <p className="eyebrow">Admin</p>
      <h1 className="mt-2 font-serif text-4xl text-obsidian md:text-5xl">Audit log</h1>
      <p className="mt-3 max-w-2xl text-sm leading-relaxed text-stone">
        The latest 200 entries. Entries cannot be edited or deleted; they are kept for six years.
      </p>

      <section className="mt-8 border border-sand bg-white">
        {error ? (
          <p className="px-6 py-8 text-sm text-red-800">The audit log could not be read: {error.message}</p>
        ) : rows.length === 0 ? (
          <p className="px-6 py-8 text-sm text-stone">No entries yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="table-rl">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>Action</th>
                  <th>Record</th>
                  <th>Details</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td className="whitespace-nowrap">{formatDate(row.created_at, true)}</td>
                    <td className="break-all">
                      {row.actor_email ?? (row.actor_role === 'system' ? 'System' : '—')}
                      <span className="chip ms-2">{row.actor_role}</span>
                    </td>
                    <td className="whitespace-nowrap font-semibold">{row.action}</td>
                    <td className="break-all text-xs">{row.target_type ? `${row.target_type} ${row.target_id ?? ''}` : '—'}</td>
                    <td className="max-w-md break-words text-xs text-stone">{summary(row.details)}</td>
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
