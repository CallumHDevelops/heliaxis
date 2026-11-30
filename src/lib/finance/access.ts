import 'server-only';
import { requirePortal } from '@/lib/auth';

/**
 * Who may see finance data: users with `finance` in profiles.portals, and admins (who have every portal).
 * Used by the pages AND the API routes, so the check is on the server and not just a hidden menu item.
 */
export async function requireFinance() {
  return requirePortal('finance');
}

export const FORBIDDEN = { error: 'You do not have access to Finance.' } as const;
