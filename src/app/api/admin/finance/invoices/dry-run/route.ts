import { NextResponse } from 'next/server';
import { requireAdmin } from '@/lib/qbo/admin-guard';
import { runDryRun } from '@/lib/invoices/server';

export const dynamic = 'force-dynamic';
export const maxDuration = 120;

/**
 * GET /api/admin/finance/invoices/dry-run : the M3 dry run (admins only). For every accepted quote, the deposit and final invoices
 * are built in memory and HAP's totals compared with QuickBooks' expected VAT. Nothing is saved, pushed or sent.
 */
export async function GET() {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Only an admin can run the invoice dry run.' }, { status: 403 });
  try {
    return NextResponse.json(await runDryRun(), { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'The dry run did not finish. Try again.' }, { status: 500 });
  }
}
