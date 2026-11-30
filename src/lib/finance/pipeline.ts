import { totalsOf, type QuoteContent } from '@/lib/quotes/types';

/**
 * Pipeline by stage (dashboard spec §4.3). A calculation, with no database in it: the loader (pipeline-data.ts) gives it rows.
 * Values are ex VAT, in integer pence, taken from the same quote totaller the quotes themselves use.
 * Stages that need invoices (fully invoiced, fully paid) stay at zero until QuickBooks invoices exist, and say so.
 */

export const STAGES_ORDER = ['leads', 'survey', 'quote_sent', 'accepted', 'scheduled', 'installing', 'handed_over', 'invoiced', 'paid'] as const;
export type PipelineStage = (typeof STAGES_ORDER)[number];

export const STAGE_LABEL: Record<PipelineStage, string> = {
  leads: 'Leads (no quote)',
  survey: 'Survey booked',
  quote_sent: 'Quote sent',
  accepted: 'Accepted',
  scheduled: 'Scheduled',
  installing: 'Installing',
  handed_over: 'Handed over',
  invoiced: 'Fully invoiced',
  paid: 'Fully paid',
};

/** Defaults, editable in Finance settings. Leads and surveys carry no value, so no probability. */
export const DEFAULT_PROBABILITY: Record<PipelineStage, number | null> = {
  leads: null, survey: null, quote_sent: 30, accepted: 100, scheduled: 100, installing: 100, handed_over: 100, invoiced: 100, paid: 100,
};

export type PipeProject = { id: string; stage: string; kind: string; install_at: string | null; tech_codes?: string[] | null };
export type PipeQuote = { project_id: string; status: string; sent_at: string | null; created_at?: string | null; content: QuoteContent };

export type PipelineRow = {
  stage: PipelineStage;
  label: string;
  count: number;
  /** Pence ex VAT; null where the stage carries no value. */
  value: number | null;
  probability: number | null;
  weighted: number | null;
  needsQuickBooks: boolean;
};

const NET = (q: PipeQuote | undefined) => (q ? totalsOf(q.content).net : 0);

/** The stage a row sits in, or null if it is not in the pipeline (lost, complete and so on). */
export function stageOf(p: PipeProject, hasQuote: boolean): PipelineStage | null {
  switch (p.stage) {
    case 'lead': case 'contacted': case 'surveyed': return hasQuote ? null : 'leads';
    case 'survey_booked': return 'survey';
    case 'quote_sent': return 'quote_sent';
    case 'won': case 'design': return p.install_at ? 'scheduled' : 'accepted';
    case 'ready': return p.install_at ? 'scheduled' : 'accepted';
    case 'install_booked': return 'scheduled';
    case 'installing': case 'commissioning': return 'installing';
    case 'handover': return 'handed_over';
    default: return null;
  }
}

export function buildPipeline(projects: PipeProject[], quotes: PipeQuote[], prob: Partial<Record<PipelineStage, number | null>> = {}, tech: string | null = null): PipelineRow[] {
  const byProject = new Map<string, PipeQuote[]>();
  for (const q of quotes) byProject.set(q.project_id, [...(byProject.get(q.project_id) ?? []), q]);
  const latest = (qs: PipeQuote[] | undefined, status: string) =>
    (qs ?? []).filter((q) => q.status === status).sort((a, b) => (b.sent_at ?? b.created_at ?? '').localeCompare(a.sent_at ?? a.created_at ?? ''))[0];

  const rows = new Map<PipelineStage, { count: number; value: number }>(STAGES_ORDER.map((s) => [s, { count: 0, value: 0 }]));
  for (const p of projects) {
    // A project with several codes (PVBS) appears under each code when filtered; with no filter it counts once.
    if (tech && !(p.tech_codes ?? []).includes(tech)) continue;
    const qs = byProject.get(p.id);
    const st = stageOf(p, (qs ?? []).length > 0);
    if (!st) continue;
    const r = rows.get(st)!;
    r.count += 1;
    if (st === 'quote_sent') r.value += NET(latest(qs, 'sent')); // the latest sent quote
    else if (st !== 'leads' && st !== 'survey') r.value += NET(latest(qs, 'accepted')); // the accepted quote
  }
  return STAGES_ORDER.map((stage) => {
    const r = rows.get(stage)!;
    const probability = prob[stage] !== undefined ? prob[stage]! : DEFAULT_PROBABILITY[stage];
    const hasValue = stage !== 'leads' && stage !== 'survey';
    return {
      stage,
      label: STAGE_LABEL[stage],
      count: r.count,
      value: hasValue ? r.value : null,
      probability,
      weighted: hasValue && probability !== null ? Math.round((r.value * probability) / 100) : null,
      needsQuickBooks: stage === 'invoiced' || stage === 'paid',
    };
  });
}

/** Weighted pipeline: open quote values × win probability, plus nothing else (accepted jobs are not "pipeline" any more). */
export const weightedPipeline = (rows: PipelineRow[]) => rows.filter((r) => r.stage === 'quote_sent').reduce((a, r) => a + (r.weighted ?? 0), 0);
