import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { logActivity } from '@/lib/crm/server';
import { DOCS_BUCKET, DOC_MIME, MAX_DOC_BYTES, ensureDocsBucket, safeName } from '@/lib/crm/server';
import { askableFields, checkProposed } from '@/lib/documents/extract-answers';
import { readFromJobDocs } from '@/lib/documents/extract-server';
import { fillFinish, fillSave, fillView, markSubmitted, requestByToken } from '@/lib/requests/server';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ token: string }> };
const json = (b: unknown, status = 200) => NextResponse.json(b, { status, headers: { 'Cache-Control': 'no-store' } });
const GONE = 'This link has been replaced or has expired. Ask the Heliaxis office (01633 965205) for a new one.';

/** The installer's link: the item's questions, one at a time. */
export async function GET(_req: Request, { params }: Ctx) {
  const { token } = await params;
  const db = createAdminClient();
  const r = await requestByToken(db, token);
  if (!r) return json({ error: GONE }, 404);
  const v = await fillView(db, r.project_id, r.target);
  if (!v) return json({ error: GONE }, 404);
  return json({ ...v, who: r.contact_name, note: r.note, submitted: !!r.submitted_at });
}

/** { answers } saves as they go; { finish: true, name, image? } signs and hands it to the office. */
export async function POST(req: Request, { params }: Ctx) {
  const { token } = await params;
  const db = createAdminClient();
  const r = await requestByToken(db, token);
  if (!r) return json({ error: GONE }, 404);
  const b = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const who = { id: null, name: `${r.contact_name} (by link)` };
  // The installer uploads the job's design from the form (a heat pump certificate asks for its figures): to this job's documents.
  if (b.action === 'design-prepare') {
    const mime = String(b.mime || '');
    if (!DOC_MIME.includes(mime)) return json({ error: 'Upload a PDF, photo, Word or Excel file.' }, 400);
    if (!(Number(b.size) > 0) || Number(b.size) > MAX_DOC_BYTES) return json({ error: 'Files must be under 25 MB.' }, 400);
    await ensureDocsBucket();
    const path = `projects/${r.project_id}/${Date.now()}-${safeName(String(b.name || 'design'))}`;
    const { data, error } = await db.storage.from(DOCS_BUCKET).createSignedUploadUrl(path);
    if (error || !data) return json({ error: 'Could not prepare the upload. Try again.' }, 500);
    return json({ uploadUrl: data.signedUrl, path });
  }
  if (b.action === 'design-save') {
    const path = String(b.path || '');
    if (!path.startsWith(`projects/${r.project_id}/`) || path.includes('..')) return json({ error: 'Bad file' }, 400);
    const { data: file } = await db.storage.from(DOCS_BUCKET).download(path);
    if (!file) return json({ error: 'That file did not upload. Try again.' }, 400);
    const { error } = await db.from('crm_documents').insert({
      project_id: r.project_id,
      category: 'design',
      name: String(b.name || '').trim().slice(0, 140) || 'Design',
      storage_path: path,
      mime: String(b.mime || '') || null,
      size: file.size || null,
      visible: false,
      source: 'upload',
    });
    if (error) return json({ error: 'Could not save the design. Try again.' }, 500);
    // Read the design for this form's design figures (flow temperature, capacity, SCoP, demand…): blank ones only, and the installer
    // still sees and can change them. A failed read never fails the upload.
    try {
      const before = await fillView(db, r.project_id, r.target);
      if (before) {
        const fields = askableFields(before.template.sections as never).filter((f) => f.fromDesign && !String(before.answers[f.key] ?? '').trim());
        if (fields.length) {
          const read = await readFromJobDocs(db, r.project_id, fields, ['design']);
          if (read.ok) {
            const { fill } = checkProposed(fields, before.answers, read.proposed);
            if (fill.length) await fillSave(db, r.project_id, r.target, Object.fromEntries(fill.map((f) => [f.key, f.value])), { id: null, name: 'Read from the design' });
          }
        }
      }
    } catch {
      /* the upload is saved either way */
    }
    const { data: p } = await db.from('crm_projects').select('enquiry_id').eq('id', r.project_id).maybeSingle();
    if (p) await logActivity({ enquiryId: String(p.enquiry_id), projectId: r.project_id, kind: 'system', body: `${r.contact_name} uploaded the design from their link`, byId: null }).catch(() => null);
  }
  if (b.answers && typeof b.answers === 'object' && !Array.isArray(b.answers)) {
    const s = await fillSave(db, r.project_id, r.target, b.answers as Record<string, unknown>, who);
    if (!s.ok) return json({ error: s.why }, 409);
  }
  if (b.finish === true) {
    const name = typeof b.name === 'string' && b.name.trim() ? b.name.trim().slice(0, 120) : r.contact_name;
    const f = await fillFinish(db, r.project_id, r.target, { name, image: typeof b.image === 'string' ? b.image : undefined }, who, 'remote');
    if (!f.ok) return json({ error: f.why }, 409);
    await markSubmitted(db, r.id);
    const { data: p } = await db.from('crm_projects').select('enquiry_id').eq('id', r.project_id).maybeSingle();
    if (p) await logActivity({ enquiryId: String(p.enquiry_id), projectId: r.project_id, kind: 'system', body: `${r.contact_name} filled in ${r.target} by their link`, byId: null }).catch(() => null);
  }
  const v = await fillView(db, r.project_id, r.target);
  return json({ ...v, who: r.contact_name, note: r.note, submitted: b.finish === true || !!r.submitted_at });
}
