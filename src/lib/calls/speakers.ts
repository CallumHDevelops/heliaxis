import type { ProviderUtterance } from './transcription';

/**
 * Which diarised speaker (A, B…) is our staff member and which is the customer. Pure. Evidence, in
 * order of weight: saying "Heliaxis" or the staff member's own name in an introduction; the customer's
 * name said as a greeting ("Hi Mrs Jones"); then who usually speaks first (we answer inbound calls,
 * the customer answers outbound ones). Low confidence is flagged rather than guessed away.
 */

export type Role = 'staff' | 'customer' | 'unknown';
export type Segment = { speaker: Role; label: string; start_ms: number; end_ms: number; text: string; confidence: number | null };

export type SpeakerMapping = { map: Record<string, Role>; confidence: 'high' | 'low'; reason: string };

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, ' ');

export function mapSpeakers(
  utterances: ProviderUtterance[],
  ctx: { direction: 'inbound' | 'outbound' | null; staffFirstNames: string[]; customerFirstName?: string | null; voicemail?: boolean }
): SpeakerMapping {
  const speakers = [...new Set(utterances.map((u) => u.speaker))];
  if (!speakers.length) return { map: {}, confidence: 'low', reason: 'no speech' };
  // A voicemail is the caller alone.
  if (ctx.voicemail) return { map: Object.fromEntries(speakers.map((s) => [s, 'customer' as Role])), confidence: 'high', reason: 'voicemail' };

  const score: Record<string, number> = Object.fromEntries(speakers.map((s) => [s, 0]));
  const why: string[] = [];
  const staffNames = ctx.staffFirstNames.map((n) => n.toLowerCase()).filter((n) => n.length >= 2);
  const cust = (ctx.customerFirstName || '').toLowerCase();

  // Early utterances carry the introductions.
  utterances.slice(0, 8).forEach((u, i) => {
    const t = ` ${norm(u.text)} `;
    const w = i < 3 ? 2 : 1;
    if (/\bheliaxis\b/.test(t)) {
      score[u.speaker] += 3 * w;
      why.push(`${u.speaker} says Heliaxis`);
    }
    for (const n of staffNames) {
      if (new RegExp(`\\b(it's|its|this is|my name is|i'm|im) ${n}\\b|\\b${n} (speaking|here)\\b`).test(t)) {
        score[u.speaker] += 3 * w;
        why.push(`${u.speaker} introduces as ${n}`);
      }
      if (new RegExp(`\\b(hi|hello|thanks|thank you|cheers) ${n}\\b`).test(t)) score[u.speaker] -= 2;
    }
    if (cust && cust.length >= 2 && new RegExp(`\\b(hi|hello|morning|afternoon|is that|speaking to|thanks|thank you) ${cust}\\b`).test(t)) {
      score[u.speaker] += 2;
      why.push(`${u.speaker} greets the customer by name`);
    }
  });

  const first = utterances[0]!.speaker;
  if (ctx.direction === 'inbound') score[first] += 1;
  if (ctx.direction === 'outbound') score[first] -= 1;

  const ranked = [...speakers].sort((a, b) => score[b] - score[a]);
  const staff = ranked[0]!;
  const map: Record<string, Role> = Object.fromEntries(speakers.map((s) => [s, s === staff ? 'staff' : 'customer'] as const));
  if (speakers.length === 1) return { map: { [staff]: 'unknown' }, confidence: 'low', reason: 'one speaker heard' };

  const margin = score[staff] - score[ranked[1]!];
  const confidence = speakers.length === 2 && margin >= 2 ? 'high' : 'low';
  const reason =
    (why.length ? why.slice(0, 3).join('; ') : 'no introductions heard') +
    (speakers.length > 2 ? `; ${speakers.length} voices` : '') +
    (confidence === 'low' ? '; mapping uncertain' : '');
  return { map, confidence, reason };
}

export function toSegments(utterances: ProviderUtterance[], m: SpeakerMapping, labels: { staff: string; customer: string }): Segment[] {
  return utterances.map((u) => {
    const role = m.map[u.speaker] ?? 'unknown';
    return {
      speaker: role,
      label: role === 'staff' ? labels.staff : role === 'customer' ? labels.customer : `Speaker ${u.speaker}`,
      start_ms: Math.max(0, Math.round(u.start_ms)),
      end_ms: Math.max(0, Math.round(u.end_ms)),
      text: u.text.trim(),
      confidence: u.confidence,
    };
  });
}

/** "[01:42] Cory (Heliaxis): …" lines for the analysis prompt, with the segment index for references. */
export function transcriptForPrompt(segments: Segment[]): string {
  const mmss = (ms: number) => {
    const s = Math.floor(ms / 1000);
    return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  };
  return segments.map((s) => `[${mmss(s.start_ms)} | ${s.start_ms}ms] ${s.speaker.toUpperCase()} (${s.label}): ${s.text}`).join('\n');
}
