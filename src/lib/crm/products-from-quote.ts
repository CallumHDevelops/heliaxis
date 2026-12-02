import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { cleanContent } from '@/lib/quotes/types';
import { productsFromQuote } from '@/lib/quotes/products';
import { logActivity } from '@/lib/crm/server';

/**
 * A job whose quote has been signed (or sent) but whose products were never ticked gets them from the quote, so the paperwork it needs
 * (proposal pack, MCS documents, handover pack) is the right set: a battery-only quote is a battery-only job. Only when the job has no
 * products yet; one a person has ticked is never changed. The signed quote is used first, then the latest sent one. Never throws.
 */
export async function fillProductsFromQuote(projectId: string): Promise<string[] | null> {
  try {
    const db = createAdminClient();
    const { data: p } = await db.from('crm_projects').select('id, enquiry_id, products').eq('id', projectId).maybeSingle();
    if (!p || (Array.isArray(p.products) && p.products.length)) return null;
    const { data: quotes } = await db.from('crm_quotes').select('title, status, content, updated_at').eq('project_id', projectId).in('status', ['accepted', 'sent']).order('updated_at', { ascending: false }).limit(10);
    const q = (quotes ?? []).find((x) => x.status === 'accepted') ?? (quotes ?? [])[0];
    if (!q) return null;
    const products = productsFromQuote(q.title as string | null, cleanContent(q.content));
    if (!products.length) return null;
    const { error } = await db.from('crm_projects').update({ products, updated_at: new Date().toISOString() }).eq('id', projectId);
    if (error) return null;
    await logActivity({ enquiryId: p.enquiry_id as string, projectId, kind: 'system', body: `Job set to ${products.join(' + ')} from the quote, so its paperwork matches` }).catch(() => null);
    return products;
  } catch {
    return null;
  }
}
