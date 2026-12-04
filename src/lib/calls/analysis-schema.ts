import { z } from 'zod';
import type { Segment } from './speakers';

/**
 * What Claude must return for a call (structured output, validated here). No length or number
 * constraints in the schema itself (structured outputs ignore them); `tidyAnalysis` enforces them.
 * Safe in the browser: the call panel uses the types.
 */

const Evidence = { evidence_quote: z.string(), timestamp_ms: z.number().int() };
const Promise_ = z.object({ what: z.string(), who: z.string(), due: z.string().nullable(), due_text: z.string().nullable(), ...Evidence });

export const CallAnalysisSchema = z.object({
  summary: z.string(),
  headline: z.string(),
  key_point_summary: z.array(z.string()),
  key_moments: z.array(
    z.object({ timestamp_ms: z.number().int(), label: z.string(), type: z.enum(['promise', 'request', 'price', 'date', 'decision', 'objection', 'risk', 'info']) })
  ),
  call_purpose: z.object({ category: z.enum(['enquiry', 'survey_booking', 'quote_follow_up', 'finance_grant', 'dno', 'install_scheduling', 'aftercare', 'complaint', 'payment', 'supplier', 'other']), detail: z.string() }),
  customer_needs: z.object({
    products: z.array(z.string()),
    property: z.string().nullable(),
    problem: z.string().nullable(),
    specs: z.string().nullable(),
    budget: z.string().nullable(),
    timeframe: z.string().nullable(),
    decision_makers: z.string().nullable(),
    finance_interest: z.string().nullable(),
  }),
  promises_by_us: z.array(Promise_),
  promises_by_customer: z.array(Promise_),
  requests: z.array(z.object({ what: z.string(), resolved_on_call: z.boolean(), resolution: z.string().nullable(), ...Evidence })),
  key_points: z.array(z.object({ point: z.string(), kind: z.enum(['price', 'date', 'spec', 'address', 'access', 'competitor', 'objection', 'other']), ...Evidence })),
  concerns_objections: z.array(z.object({ concern: z.string(), handling: z.string().nullable(), resolved: z.boolean(), ...Evidence })),
  next_steps: z.array(z.object({ action: z.string(), owner: z.enum(['us', 'customer', 'both']), due: z.string().nullable(), due_text: z.string().nullable(), ...Evidence })),
  follow_up_tasks: z.array(z.object({ title: z.string(), owner: z.enum(['us', 'customer']), due: z.string().nullable(), priority: z.enum(['low', 'normal', 'high']) })),
  sentiment: z.object({ value: z.enum(['positive', 'neutral', 'negative']), reason: z.string() }),
  urgency: z.object({ value: z.enum(['low', 'medium', 'high']), reason: z.string() }),
  buying_signal: z.object({ value: z.enum(['none', 'weak', 'strong']), reason: z.string() }),
  risks: z.array(z.object({ risk: z.string(), severity: z.enum(['low', 'medium', 'high']), ...Evidence })),
  data_updates: z.array(z.object({ field: z.enum(['email', 'address', 'postcode', 'preferred_contact_time', 'name', 'phone', 'other']), value: z.string(), ...Evidence })),
  project_match: z.object({ project_id: z.string().nullable(), confidence: z.enum(['high', 'medium', 'low']), reason: z.string() }),
  diarisation_issue: z.string().nullable(),
});

export type CallAnalysis = z.infer<typeof CallAnalysisSchema>;

const clip = (s: string, n: number) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const isoDate = (s: string | null) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) ? s : null);

/**
 * Enforce what the schema can't: lengths, list sizes, real dates, and timestamps that are real
 * transcript lines (snapped to the start of the line they fall in, clamped to the call).
 */
export function tidyAnalysis(a: CallAnalysis, segments: Segment[], durationMs: number | null, projectIds: string[]): CallAnalysis {
  const starts = segments.map((s) => s.start_ms).sort((x, y) => x - y);
  const maxMs = durationMs ?? (segments.at(-1)?.end_ms || 0);
  const snap = (ms: number) => {
    if (!starts.length) return 0;
    const t = Math.max(0, Math.min(Math.round(ms), maxMs || ms));
    let best = starts[0]!;
    for (const s of starts) if (s <= t) best = s;
    return best;
  };
  const ev = <T extends { evidence_quote: string; timestamp_ms: number }>(x: T): T => ({ ...x, evidence_quote: clip(x.evidence_quote, 240), timestamp_ms: snap(x.timestamp_ms) });
  const prom = (p: CallAnalysis['promises_by_us'][number]) => ev({ ...p, what: clip(p.what, 200), due: isoDate(p.due) });
  return {
    ...a,
    summary: clip(a.summary, 900),
    headline: clip(a.headline, 90),
    key_point_summary: a.key_point_summary.map((s) => clip(s, 160)).filter(Boolean).slice(0, 6),
    key_moments: a.key_moments
      .map((m) => ({ ...m, label: clip(m.label, 35), timestamp_ms: snap(m.timestamp_ms) }))
      .sort((x, y) => x.timestamp_ms - y.timestamp_ms)
      .slice(0, 8),
    promises_by_us: a.promises_by_us.map(prom),
    promises_by_customer: a.promises_by_customer.map(prom),
    requests: a.requests.map(ev),
    key_points: a.key_points.map(ev),
    concerns_objections: a.concerns_objections.map(ev),
    next_steps: a.next_steps.map((n) => ev({ ...n, due: isoDate(n.due) })),
    follow_up_tasks: a.follow_up_tasks.map((t) => ({ ...t, title: clip(t.title, 120), due: isoDate(t.due) })).slice(0, 10),
    risks: a.risks.map(ev),
    data_updates: a.data_updates.map((d) => ev({ ...d, value: clip(d.value, 300) })),
    project_match:
      a.project_match.project_id && projectIds.includes(a.project_match.project_id)
        ? a.project_match
        : { project_id: null, confidence: 'low', reason: a.project_match.project_id ? 'not one of the open jobs' : a.project_match.reason },
  };
}

/** Validate an untrusted value (a stored result, or the model's JSON text). */
export function parseAnalysis(raw: unknown): { ok: true; value: CallAnalysis } | { ok: false; error: string } {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return { ok: false, error: 'not JSON' };
    }
  }
  const r = CallAnalysisSchema.safeParse(v);
  return r.success ? { ok: true, value: r.data } : { ok: false, error: r.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
}
