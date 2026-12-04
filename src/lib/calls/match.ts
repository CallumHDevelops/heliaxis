import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { aliasDigits, toE164 } from './phone';

/**
 * Who a call was with. The other party's number (E.164) is compared with every phone field in the
 * CRM, after normalising each stored number the same way (stored as +44…, 07… and odd formats):
 *
 * 1. Staff (profiles.phone): an internal call. Logged, never analysed.
 * 2. Customers: enquiries.phone, crm_contacts.mobile (and the jobs they're on), organisations.phone.
 *    A number left behind by a merge (crm_aliases kind 'phone') resolves to the surviving record.
 * 3. Suppliers and subcontractors: suppliers, subcontractors, their operatives and site contacts,
 *    and our own operatives. Kept off the "unmatched" list and labelled as a supplier call.
 *
 * No match, or a withheld number: unmatched, for someone to assign. Contacts are never created.
 */

export type MatchResult =
  | { kind: 'internal'; staffId: string; method: string }
  | { kind: 'customer'; enquiryId: string; contactId: string | null; projectIds: string[]; name: string | null; method: string; ambiguous: boolean }
  | { kind: 'supplier'; table: string; id: string; name: string; method: string }
  | { kind: 'unmatched'; method: string };

type Row = Record<string, unknown>;

async function rows(table: string, cols: string, phoneCol: string, like: string[]): Promise<Row[]> {
  // Narrow by the last 9 digits (any stored format contains them), then compare exactly after normalising.
  const db = createAdminClient();
  const ors = like.map((l) => `${phoneCol}.ilike."*${l}*"`).join(',');
  const { data, error } = await db.from(table).select(cols).or(ors).limit(50);
  if (error) return [];
  return (data ?? []) as unknown as Row[];
}

/** Stored numbers can be spaced ("07700 900 123"): match on the tail digits in a few groupings. */
export function tailPatterns(e164: string): string[] {
  const d = e164.replace(/\D/g, '');
  const t = d.slice(-9);
  return [t, `${t.slice(0, 3)} ${t.slice(3)}`, `${t.slice(0, 4)} ${t.slice(4)}`, `${t.slice(0, 3)} ${t.slice(3, 6)} ${t.slice(6)}`];
}

const same = (stored: unknown, e164: string) => typeof stored === 'string' && toE164(stored) === e164;

/** The record a merged-away enquiry now lives on. */
async function survivingEnquiry(id: string): Promise<string> {
  const db = createAdminClient();
  let cur = id;
  for (let i = 0; i < 5; i++) {
    const { data } = await db.from('crm_merges').select('kept_enquiry_id').eq('gone_enquiry_id', cur).is('cancelled', null).maybeSingle();
    if (!data?.kept_enquiry_id || data.kept_enquiry_id === cur) break;
    cur = data.kept_enquiry_id as string;
  }
  return cur;
}

export async function matchNumber(e164: string | null): Promise<MatchResult> {
  if (!e164) return { kind: 'unmatched', method: 'withheld number' };
  const like = tailPatterns(e164);
  const db = createAdminClient();

  const staff = (await rows('profiles', 'id, phone', 'phone', like)).filter((r) => same(r.phone, e164));
  if (staff.length) return { kind: 'internal', staffId: staff[0]!.id as string, method: 'profiles.phone' };

  // Customers.
  const enquiries = (await rows('enquiries', 'id, name, phone, created_at', 'phone', like)).filter((r) => same(r.phone, e164));
  const contacts = (await rows('crm_contacts', 'id, name, mobile, organisation_id', 'mobile', like)).filter((r) => same(r.mobile, e164));
  const enquiryIds = new Set<string>(enquiries.map((r) => r.id as string));
  const projectIds = new Set<string>();
  let contactId: string | null = null;
  let name: string | null = (enquiries[0]?.name as string) ?? null;
  let method = enquiries.length ? 'enquiries.phone' : '';

  if (contacts.length) {
    contactId = contacts[0]!.id as string;
    name = name ?? ((contacts[0]!.name as string) || null);
    method = method || 'crm_contacts.mobile';
    const ids = contacts.map((c) => c.id as string);
    const [{ data: links }, { data: owned }] = await Promise.all([
      db.from('crm_project_contacts').select('project_id').in('contact_id', ids),
      db.from('crm_projects').select('id, enquiry_id').in('contact_id', ids),
    ]);
    const pids = [...new Set([...(links ?? []).map((l) => l.project_id as string), ...(owned ?? []).map((p) => p.id as string)])];
    if (pids.length) {
      const { data: ps } = await db.from('crm_projects').select('id, enquiry_id').in('id', pids);
      for (const p of ps ?? []) {
        projectIds.add(p.id as string);
        enquiryIds.add(p.enquiry_id as string);
      }
    }
  }
  if (!enquiryIds.size) {
    const { data: alias } = await db.from('crm_aliases').select('enquiry_id, project_id').eq('kind', 'phone').eq('value', aliasDigits(e164)).limit(5);
    for (const a of alias ?? []) {
      if (a.enquiry_id) enquiryIds.add(a.enquiry_id as string);
      if (a.project_id) projectIds.add(a.project_id as string);
    }
    if (enquiryIds.size) method = 'crm_aliases (merged record)';
  }
  if (!enquiryIds.size) {
    const orgs = (await rows('organisations', 'id, name, phone', 'phone', like)).filter((r) => same(r.phone, e164));
    if (orgs.length) {
      const { data: ps } = await db.from('crm_projects').select('id, enquiry_id').eq('organisation_id', orgs[0]!.id as string);
      for (const p of ps ?? []) {
        projectIds.add(p.id as string);
        enquiryIds.add(p.enquiry_id as string);
      }
      name = (orgs[0]!.name as string) || null;
      if (enquiryIds.size) method = 'organisations.phone';
    }
  }

  if (enquiryIds.size) {
    // Merged records resolve to the one that was kept.
    const resolved = [...new Set(await Promise.all([...enquiryIds].map(survivingEnquiry)))];
    let enquiryId = resolved[0]!;
    if (resolved.length > 1) {
      // The customer with the most recently active job wins; flagged for review.
      const { data: ps } = await db.from('crm_projects').select('enquiry_id, updated_at').in('enquiry_id', resolved).order('updated_at', { ascending: false }).limit(1);
      enquiryId = (ps?.[0]?.enquiry_id as string) ?? enquiryId;
    }
    const { data: jobs } = await db.from('crm_projects').select('id').eq('enquiry_id', enquiryId);
    const { data: enq } = await db.from('enquiries').select('name').eq('id', enquiryId).maybeSingle();
    return {
      kind: 'customer',
      enquiryId,
      contactId,
      projectIds: [...new Set([...(jobs ?? []).map((j) => j.id as string)])],
      name: (enq?.name as string) || name,
      method,
      ambiguous: resolved.length > 1,
    };
  }

  // Suppliers and subcontractors.
  const supplierSources: { table: string; cols: string; phone: string; name: (r: Row) => string }[] = [
    { table: 'suppliers', cols: 'id, name, phone', phone: 'phone', name: (r) => String(r.name ?? 'Supplier') },
    { table: 'subcontractors', cols: 'id, company_name, phone', phone: 'phone', name: (r) => String(r.company_name ?? 'Subcontractor') },
    { table: 'subcontractor_operatives', cols: 'id, full_name, phone, subcontractor_id', phone: 'phone', name: (r) => String(r.full_name ?? 'Subcontractor') },
    { table: 'site_contacts', cols: 'id, name, mobile, subcontractor_id', phone: 'mobile', name: (r) => String(r.name ?? 'Site contact') },
    { table: 'operatives', cols: 'id, full_name, phone', phone: 'phone', name: (r) => String(r.full_name ?? 'Operative') },
  ];
  for (const s of supplierSources) {
    const hit = (await rows(s.table, s.cols, s.phone, like)).find((r) => same(r[s.phone], e164));
    if (hit) return { kind: 'supplier', table: s.table, id: hit.id as string, name: s.name(hit), method: `${s.table}.${s.phone}` };
  }

  return { kind: 'unmatched', method: 'no CRM record has this number' };
}

/** Open jobs (not lost, not handed over) for the analysis context and the job pick. */
export async function openJobs(projectIds: string[]) {
  if (!projectIds.length) return [];
  const { data } = await createAdminClient()
    .from('crm_projects')
    .select('id, title, stage, products, next_step, updated_at')
    .in('id', projectIds)
    .not('stage', 'in', '(lost,handover)')
    .order('updated_at', { ascending: false });
  return (data ?? []) as { id: string; title: string; stage: string; products: string[] | null; next_step: string | null; updated_at: string }[];
}
