import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { loadJobs } from '@/lib/crm/predict-server';
import { priorities, typicalCycle, typicalValue, winRates, THIN } from '@/lib/crm/predict';

/**
 * What the CRM's own history says: which leads win, which to chase first, how long a sale takes. Read-only. Every figure is
 * worked out by src/lib/crm/predict.ts from jobs already won or lost; thin samples are flagged, nothing is invented.
 */
const obj = (properties: Record<string, unknown>) => ({ type: 'object' as const, properties, required: Object.keys(properties), additionalProperties: false });
const r1 = (n: number | null) => (n == null ? null : Math.round(n * 10) / 10);
const pct = (n: number | null) => (n == null ? null : Math.round(n * 100));

export const PREDICT_TOOLS: Anthropic.Tool[] = [
  {
    name: 'lead_priorities',
    description: 'Open leads and quotes ranked by which are most worth chasing now, from what past won and lost jobs say (lead source win rate, how far along it is, quote value, days quiet), each with its reasons. Use for "who should I chase?", "which leads are worth my time?". Say when a figure rests on few jobs.',
    input_schema: obj({ limit: { type: 'number', description: 'How many to return (1 to 15). Use 5 if unsure.' } }),
  },
  {
    name: 'win_rates',
    description: 'What the history says: overall win rate, win rate by lead source and by product, the usual days from lead to win and the usual won value. Use for "which lead source works best?" and "how long does a sale take?". Rates from few jobs are marked thin.',
    input_schema: obj({}),
  },
];
export const PREDICT_NAMES = new Set(PREDICT_TOOLS.map((t) => t.name));

export async function runPredictTool(name: string, input: Record<string, unknown>): Promise<string> {
  const jobs = await loadJobs();
  if (!jobs.length) return 'There are no jobs in the CRM yet, so there is nothing to learn from.';
  if (name === 'lead_priorities') {
    const n = Math.min(15, Math.max(1, Math.round(Number(input.limit)) || 5));
    const top = priorities(jobs).slice(0, n);
    if (!top.length) return 'There are no open leads or quotes.';
    return JSON.stringify({
      note: `Estimates from past jobs, not promises. Sources with fewer than ${THIN} decided jobs are marked thin.`,
      priorities: top.map((p) => ({ project_id: p.job.id, title: p.job.title, stage: p.job.stage, source: p.job.source, chance_percent: pct(p.probability), value_gbp: p.value ? Math.round(p.value) : null, days_quiet: Math.round(p.idleDays), why: p.reasons })),
    });
  }
  if (name === 'win_rates') {
    const bySource = winRates(jobs, (j) => [j.source || 'unknown']);
    const byProduct = winRates(jobs, (j) => (j.products.length ? j.products : ['unspecified']));
    const cycle = typicalCycle(jobs);
    const value = typicalValue(jobs);
    const row = (r: (typeof bySource.rates)[number]) => ({ name: r.key, won: r.won, lost: r.lost, open: r.open, win_rate_percent: pct(r.rate), adjusted_percent: pct(r.shrunk), thin: r.thin });
    return JSON.stringify({
      overall_win_rate_percent: pct(bySource.overall),
      jobs_decided: bySource.rates.reduce((s, r) => s + r.decided, 0),
      by_source: bySource.rates.map(row),
      by_product: byProduct.rates.map(row),
      usual_days_to_win: r1(cycle.days),
      won_jobs_timed: cycle.n,
      usual_won_value_gbp: value.value ? Math.round(value.value) : null,
      won_jobs_with_a_quote: value.n,
      note: 'adjusted_percent pulls a small sample towards the overall rate; use it, and say so, when thin is true.',
    });
  }
  return `Unknown tool ${name}`;
}
