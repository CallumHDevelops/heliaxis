import { createAdminClient } from '@/lib/supabase/admin';
import { crmSession, json } from '@/lib/crm/server';

export const dynamic = 'force-dynamic';

/** One CSV cell, always quoted; a leading = + - @ gets a ' so a spreadsheet shows it as text, not a formula. */
function cell(v: unknown): string {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return `"${s.replace(/"/g, '""')}"`;
}

/**
 * GET: the addresses run through the estimator as a CSV for a mail merge. ?for=letters (the default) leaves out anyone who has
 * opted out or already asked for a quote; ?for=all is everything. Admins only.
 */
export async function GET(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (s.profile.role !== 'admin') return json({ error: 'Admins only.' }, 403);
  const all = new URL(req.url).searchParams.get('for') === 'all';
  let q = createAdminClient().from('estimator_lookups').select('address, postcode, first_at, last_at, lookups, found, roof, enquiry_id, opted_out, letter_sent_at').order('last_at', { ascending: false }).limit(5000);
  if (!all) q = q.eq('opted_out', false).is('enquiry_id', null);
  const { data, error } = await q;
  if (error) return json({ error: 'The list is not set up yet: run supabase/estimator-lookups.sql.' }, 500);
  const head = ['Name', 'Address line 1', 'Address line 2', 'Town', 'Postcode', 'Panels the roof takes', 'Roof faces', 'First looked up', 'Last looked up', 'Times looked up', 'Asked for a quote', 'Opted out', 'Last letter'];
  const rows = (data ?? []).map((r) => {
    // "1 High Street, Caldicot, NP26 5SA": the postcode on its own, the rest split into up to three lines.
    const parts = String(r.address).split(',').map((x) => x.trim()).filter((x) => x && x.toUpperCase().replace(/\s+/g, '') !== String(r.postcode).replace(/\s+/g, ''));
    const town = parts.length > 1 ? parts[parts.length - 1] : '';
    const lines = parts.length > 1 ? parts.slice(0, -1) : parts;
    const roof = (r.roof ?? {}) as { maxPanels?: number; bearing?: number };
    return ['The Homeowner', lines[0] ?? '', lines.slice(1).join(', '), town, r.postcode, r.found ? (roof.maxPanels ?? '') : '', r.found ? (roof.bearing ?? '') : '', String(r.first_at).slice(0, 10), String(r.last_at).slice(0, 10), r.lookups, r.enquiry_id ? 'Yes' : 'No', r.opted_out ? 'Yes' : 'No', r.letter_sent_at ? String(r.letter_sent_at).slice(0, 10) : ''];
  });
  const csv = [head, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  return new Response('﻿' + csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="estimator-addresses-${new Date().toISOString().slice(0, 10)}.csv"`, 'Cache-Control': 'no-store' } });
}

/** POST { id, action: 'opt_out' | 'opt_in' | 'letter_sent' }: mark one address. Admins only. */
export async function POST(req: Request) {
  const s = await crmSession();
  if (!s) return json({ error: 'unauthorized' }, 401);
  if (s.profile.role !== 'admin') return json({ error: 'Admins only.' }, 403);
  const b = (await req.json().catch(() => ({}))) as { id?: string; action?: string };
  if (!b.id || !/^[0-9a-f-]{36}$/.test(b.id)) return json({ error: 'No address given.' }, 400);
  const now = new Date().toISOString();
  const change = b.action === 'opt_out' ? { opted_out: true, opted_out_at: now } : b.action === 'opt_in' ? { opted_out: false, opted_out_at: null } : b.action === 'letter_sent' ? { letter_sent_at: now } : null;
  if (!change) return json({ error: 'Unknown action.' }, 400);
  const { error } = await createAdminClient().from('estimator_lookups').update(change).eq('id', b.id);
  return error ? json({ error: 'Could not save that.' }, 500) : json({ ok: true });
}
