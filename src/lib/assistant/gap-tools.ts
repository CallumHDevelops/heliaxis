import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { createAdminClient } from '@/lib/supabase/admin';
import { s } from './design-tools';

/**
 * When Metis cannot do something she was asked, she writes it down here (what was asked, what she would need). That list is
 * the to-do list for improving her: each item is built, then marked fixed. Nothing here changes a customer's records.
 */

export const GAP_TOOLS: Anthropic.Tool[] = [
  {
    name: 'log_gap',
    description:
      'Call this whenever you cannot do something the user asked because you have no tool or ability for it (for example "edit an existing record", "attach a file to a product", "move a diary entry"). Say what they asked and what you would need. Do it before you reply, then tell the user plainly that you have logged it so it can be added, and offer the nearest thing you can do now. Do not call it for things you decided not to do, or for missing information you can simply ask the user for.',
    input_schema: {
      type: 'object',
      properties: {
        asked: { type: 'string', description: 'What the user asked for, in one or two sentences.' },
        missing: { type: 'string', description: 'What you would need to do it: the tool or ability that does not exist.' },
      },
      required: ['asked', 'missing'],
      additionalProperties: false,
    },
  },
];
export const GAP_NAMES = new Set(GAP_TOOLS.map((t) => t.name));

export async function runGapTool(name: string, input: Record<string, unknown>, me: { id: string; name: string }): Promise<string> {
  if (name !== 'log_gap') return `Unknown tool ${name}`;
  const asked = s(input.asked).slice(0, 600);
  const missing = s(input.missing).slice(0, 600);
  if (!asked || !missing) return 'Say what was asked and what is missing.';
  const db = createAdminClient();
  // The same gap twice in a row is one gap.
  const { data: open } = await db.from('metis_gaps').select('id, missing').eq('status', 'open').order('created_at', { ascending: false }).limit(50);
  const norm = (t: string) => t.toLowerCase().replace(/[^a-z0-9 ]/g, '').trim();
  if (open?.some((g) => norm(String(g.missing)) === norm(missing))) return 'Already logged. Tell the user it is on the list to be added.';
  const { error } = await db.from('metis_gaps').insert({ user_id: me.id, user_name: me.name, asked, missing });
  if (error) return 'Could not log it, but tell the user clearly what you cannot do.';
  return 'Logged. Tell the user it is on the list to be added, and offer the nearest thing you can do now.';
}
