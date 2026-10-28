import { Notice } from '@/components/form';
import { NO_SERVICE_ROLE_TITLE, NOT_CONFIGURED_TITLE } from '@/lib/admin/action-state';

/**
 * What an admin screen shows when it cannot reach the database: preview mode has no Supabase
 * project, and a configured project still needs the service role key on the server.
 */
export function AdminUnavailable({ reason }: { reason: 'not-configured' | 'no-service-role' }) {
  if (reason === 'no-service-role') {
    return (
      <Notice tone="pacific" title={NO_SERVICE_ROLE_TITLE}>
        <p>Set SUPABASE_SERVICE_ROLE_KEY on the server. Admin reads and writes run through it.</p>
      </Notice>
    );
  }
  return (
    <Notice tone="pacific" title={NOT_CONFIGURED_TITLE}>
      <p>
        Set NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY,
        then sign in with an admin account to use this screen.
      </p>
    </Notice>
  );
}
