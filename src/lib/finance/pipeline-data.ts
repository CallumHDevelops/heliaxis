import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { buildPipeline, type PipeProject, type PipeQuote, type PipelineRow } from './pipeline';
import { loadSettings } from './settings';

/**
 * Reads the CRM for the pipeline. Falls back gracefully before the project-refs migration (no tech_codes column).
 * Win probabilities come from Finance settings (stages not set there keep the defaults in pipeline.ts).
 */
export async function loadPipeline(tech: string | null): Promise<{ rows: PipelineRow[]; asOf: string }> {
  const db = createAdminClient();
  let projects: PipeProject[] = [];
  const full = await db.from('crm_projects').select('id, stage, kind, install_at, tech_codes').limit(5000);
  if (!full.error) projects = (full.data ?? []) as PipeProject[];
  else {
    const basic = await db.from('crm_projects').select('id, stage, install_at').limit(5000);
    projects = ((basic.data ?? []) as { id: string; stage: string; install_at: string | null }[]).map((p) => ({ ...p, kind: 'lead', tech_codes: [] }));
  }
  const [{ data: qs }, settings] = await Promise.all([
    db.from('crm_quotes').select('project_id, status, sent_at, created_at, content').in('status', ['sent', 'accepted']).limit(5000),
    loadSettings(),
  ]);
  return { rows: buildPipeline(projects, (qs ?? []) as PipeQuote[], settings.win_probability, tech), asOf: new Date().toISOString() };
}
