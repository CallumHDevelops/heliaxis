import 'server-only';
import { requireApproved } from '@/lib/auth';

/** QuickBooks connection routes are for admins only (a finance member can look, but not connect or disconnect). */
export async function requireAdmin() {
  const s = await requireApproved();
  if (!s || s.profile.role !== 'admin') return null;
  return s;
}
