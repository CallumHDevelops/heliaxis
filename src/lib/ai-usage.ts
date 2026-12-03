import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { callCostUsd, type Usage } from '@/lib/social/costs';

export type AiFeature = 'eic_read' | 'proposal_read' | 'quote_intro' | 'quote_included' | 'mcs_read' | 'label_read' | 'blog' | 'assistant' | 'cms_page' | 'seo_teardown' | 'seo_content' | 'mail_triage' | 'mail_draft' | 'mail_style' | 'roof_review' | 'call_analysis' | 'call_transcription';

/** Saves what one model call cost (ai-usage.sql). Never throws: a missing table or a failed write must never stop the work itself. */
export async function recordAi(feature: AiFeature, model: string, usage: Usage | null | undefined, ref?: string | null) {
  if (!usage) return;
  try {
    await createAdminClient().from('ai_usage').insert({
      feature,
      ref: ref ?? null,
      model,
      input_tokens: usage.input_tokens ?? 0,
      output_tokens: usage.output_tokens ?? 0,
      cache_read_tokens: usage.cache_read_input_tokens ?? 0,
      cache_write_tokens: usage.cache_creation_input_tokens ?? 0,
      cost_usd: callCostUsd(model, usage),
    });
  } catch {
    // best effort
  }
}

/** An OpenAI-style answer's usage (OpenRouter), saved as the same kind of row. */
export async function recordChatUsage(feature: AiFeature, model: string, usage: { prompt_tokens?: number; completion_tokens?: number } | null | undefined, ref?: string | null) {
  if (!usage) return;
  await recordAi(feature, model, { input_tokens: usage.prompt_tokens ?? 0, output_tokens: usage.completion_tokens ?? 0 }, ref);
}

/** A call priced by something other than tokens (speech to text, by the second): the cost is given. */
export async function recordAiCost(feature: AiFeature, model: string, costUsd: number, ref?: string | null) {
  try {
    await createAdminClient().from('ai_usage').insert({ feature, ref: ref ?? null, model, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_write_tokens: 0, cost_usd: Math.round(costUsd * 1e6) / 1e6 });
  } catch {
    // best effort
  }
}
