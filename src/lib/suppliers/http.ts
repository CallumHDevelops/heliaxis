import 'server-only';
import { NextResponse } from 'next/server';
import { SupplierError } from './server';

/** Small helpers shared by the /api/admin/suppliers routes. */

export const NO_STORE = { 'Cache-Control': 'private, no-store' };
export const FORBIDDEN_FINANCE = { error: 'You do not have access to Finance.' };

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

export async function body(req: Request): Promise<Record<string, unknown>> {
  const b = await req.json().catch(() => null);
  return b && typeof b === 'object' && !Array.isArray(b) ? (b as Record<string, unknown>) : {};
}

/** A SupplierError becomes its message and status; anything else a plain 500 with no detail. */
export function fail(e: unknown, fallback = 'That did not work. Try again.') {
  if (e instanceof SupplierError) return json({ error: e.message }, e.status);
  return json({ error: fallback }, 500);
}

export const isAdminSession = (s: { profile: { role?: string | null } } | null) => s?.profile.role === 'admin';
