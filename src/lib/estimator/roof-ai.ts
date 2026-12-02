import 'server-only';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { recordAi } from '@/lib/ai-usage';
import { ASSISTANT_MODEL, assistantConfigured } from '@/lib/assistant/run';
import type { RoofPicture, RoofReview } from './layers';

/**
 * The AI check of a roof: Claude looks at the house's patch of the aerial picture (from Google's Solar API, the same picture the
 * analysis reads skylights from) with what the height map found, confirms or corrects each object, adds what was missed, and
 * reads the roof's material and colour. The analysis folds the answer in before the panels are laid (layers.ts applyReview):
 * anything measured standing up is kept whatever the picture seems to show. On by default; off without ANTHROPIC_API_KEY, or with ROOF_AI=off.
 */
export const roofAiOn = () => assistantConfigured() && process.env.ROOF_AI !== 'off';
const MODEL = process.env.ROOF_AI_MODEL || ASSISTANT_MODEL;

const KINDS = ['chimney', 'vent', 'dormer', 'skylight', 'panels', 'aerial', 'tree', 'raised'] as const;
const Box = z.object({ left: z.number(), top: z.number(), right: z.number(), bottom: z.number() });
const Answer = z.object({
  roof_material: z.enum(['slate', 'concrete_tile', 'clay_tile', 'metal', 'felt', 'other', 'cannot_tell']),
  roof_colour_hex: z.string().describe('The main roof covering colour as #rrggbb, as it looks in the picture.'),
  checked: z.array(z.object({ id: z.number(), verdict: z.enum(['confirmed', 'not_there', 'different']), kind: z.enum(KINDS).nullable() })),
  found: z.array(z.object({ kind: z.enum(KINDS), box: Box })),
  confidence: z.enum(['low', 'medium', 'high']),
  notes: z.string().describe('One or two short sentences for the surveyor: anything on this roof worth checking on the visit.'),
});

const PROMPT = (p: RoofPicture) => `This is an aerial photo of one house's roof, north at the top, ${p.width} × ${p.height} pixels, each pixel about ${Math.round(p.metresPerPixel * 100)} cm. The house we are quoting solar panels for is the building in the middle; ignore other buildings, gardens and the street.

From height data we found these roof planes (letter, compass direction it faces, pitch, its middle in pixels):
${p.planes.map((q) => `- ${q.letter}: faces ${q.bearing}°, ${q.pitch}°, at (${q.at[0]}, ${q.at[1]})`).join('\n') || '- none'}

And these things on the roof (id, kind, box in pixels [left, top, right, bottom], height above the roof in metres; 0 means found from the picture only):
${p.objects.map((o) => `- ${o.id}: ${o.kind}, [${o.box.join(', ')}], ${o.heightM} m`).join('\n') || '- none'}

1. Check each thing listed: "confirmed" if you can see it there, "not_there" if that spot is plain roof, or "different" with the right kind.
   Height data alone often mixes up dormers and chimneys, so look hard at those: a dormer is built out of the roof slope with a
   window in its front face (looking down the slope) and its own small roof, usually at least a window wide; a chimney is a
   narrow brick or rendered stack, often with pots on top, and no window. "raised" means a part of the roof we could not place:
   say what it really is (often a dormer, or two dormers side by side) if you can see it.
2. List anything on this house's roof that panels must keep clear of and is not listed: vents, flues and soil pipes ("vent"), skylights and roof windows ("skylight"), aerials and satellite dishes ("aerial"), solar panels or solar thermal already fitted ("panels"), chimneys, dormers, and trees overhanging the roof ("tree"). Give each a tight box in this picture's pixels. Only list what you can clearly see; leave out anything you are unsure of.
3. Say what the main roof covering is and its colour.
Confidence is how clear the picture is for this job. Notes are for the surveyor, in plain words.`;

export async function reviewRoof(pic: RoofPicture, ref?: string): Promise<RoofReview | null> {
  if (!roofAiOn()) return null;
  try {
    const res = await new Anthropic().beta.messages.create(
      {
        model: MODEL,
        max_tokens: 4000,
        output_config: { effort: 'medium', format: betaZodOutputFormat(Answer) },
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'image', source: { type: 'base64', media_type: 'image/png', data: Buffer.from(pic.png).toString('base64') } },
              { type: 'text', text: PROMPT(pic) },
            ],
          },
        ],
      },
      { timeout: 20_000, maxRetries: 0 }
    );
    await recordAi('roof_review', res.model, res.usage, ref ?? null);
    if (res.stop_reason === 'refusal') return null;
    const last = res.content.filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text').at(-1)?.text;
    const parsed = last ? Answer.safeParse(JSON.parse(last)) : null;
    if (!parsed?.success) return null;
    const a = parsed.data;
    return {
      material: a.roof_material === 'cannot_tell' ? null : a.roof_material,
      colour: /^#[0-9a-f]{6}$/i.test(a.roof_colour_hex) ? a.roof_colour_hex : null,
      checked: a.checked.map((c) => ({ id: c.id, verdict: c.verdict, kind: c.kind })),
      found: a.found.map((f) => ({ kind: f.kind, box: [f.box.left, f.box.top, f.box.right, f.box.bottom] as [number, number, number, number] })),
      confidence: a.confidence,
      notes: a.notes,
    };
  } catch (e) {
    console.error('Roof AI check failed', e instanceof Error ? e.message : e);
    return null;
  }
}
