import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { cleanContent, totalsOf } from '@/lib/quotes/types';
import type { Job } from './predict';

/** Every job with its lead source and newest quote, for src/lib/crm/predict.ts (what the history says about which leads win). */
export async function loadJobs(): Promise<Job[]> {
  const db = createAdminClient();
  const { data: projects } = await db.from('crm_projects').select('id, enquiry_id, title, stage, products, created_at, stage_changed_at, updated_at, accepted_at').order('created_at', { ascending: false }).limit(3000);
  if (!projects?.length) return [];
  const enquiryIds = [...new Set(projects.map((p) => p.enquiry_id as string))];
  const sources = new Map<string, string>();
  const quoteOf = new Map<string, { gross: number; status: string }>();
  for (let i = 0; i < enquiryIds.length; i += 200) {
    const slice = enquiryIds.slice(i, i + 200);
    const [{ data: e }, { data: q }] = await Promise.all([
      db.from('enquiries').select('id, source').in('id', slice),
      db.from('crm_quotes').select('project_id, status, content, updated_at').in('enquiry_id', slice).order('updated_at', { ascending: false }),
    ]);
    for (const r of e ?? []) sources.set(r.id as string, String(r.source || 'unknown'));
    for (const r of q ?? []) {
      const id = r.project_id as string | null;
      if (!id || quoteOf.has(id) || r.status === 'declined' || r.status === 'expired') continue;
      try {
        quoteOf.set(id, { gross: totalsOf(cleanContent(r.content)).gross / 100, status: String(r.status) });
      } catch {
        // A quote that can't be totalled adds nothing.
      }
    }
  }
  return projects.map((p) => {
    const q = quoteOf.get(p.id as string);
    return {
      id: p.id as string,
      title: String(p.title ?? ''),
      stage: String(p.stage),
      source: sources.get(p.enquiry_id as string) ?? 'unknown',
      products: (p.products as string[] | null) ?? [],
      createdAt: p.created_at as string,
      movedAt: (p.stage_changed_at as string | null) ?? (p.updated_at as string | null) ?? (p.created_at as string),
      wonAt: (p.accepted_at as string | null) ?? null,
      quoteGross: q?.gross ?? null,
      quoteStatus: q?.status ?? null,
    };
  });
}
