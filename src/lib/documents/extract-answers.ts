import type { TemplateField } from '@/lib/templates/types';

/**
 * Turning what a document says into answers for a form's fields. Pure: no model, no database.
 * The model (or Metis herself, reading an attachment) proposes a value per field key; this checks each one fits its field
 * (a number is a number, a choice is one of the options, a date is a date) and drops anything that doesn't, so nothing odd
 * reaches a certificate. Only fields that are still blank are filled, unless asked to replace.
 */

export type Proposed = { key: string; value: string | number | null; evidence?: string | null };
export type Checked = { key: string; label: string; value: string; evidence: string };
export type Rejected = { key: string; label: string; why: string };

const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

/** The words a model might write for "nothing": never an answer. */
const NOTHING = /^(null|none|n\/a|na|not (stated|given|found|shown|provided|applicable)|unknown|-+|\?)$/i;

/** One value, made to fit its field; null if it can't. */
export function fitValue(f: Pick<TemplateField, 'kind' | 'options' | 'unit'>, raw: unknown): string | null {
  if (blank(raw)) return null;
  const t = String(raw).trim();
  if (NOTHING.test(t)) return null;
  switch (f.kind) {
    case 'number': {
      const m = /^[-+]?\d[\d,]*(\.\d+)?|^[-+]?\.\d+/.exec(t.replace(/\s+/g, ''));
      if (!m) return null;
      const n = Number(m[0].replace(/,/g, ''));
      return Number.isFinite(n) ? String(n) : null;
    }
    case 'choice': {
      const o = (f.options ?? []).find((x) => x.toLowerCase() === t.toLowerCase());
      return o ?? null;
    }
    case 'yesno': {
      const v = t.toLowerCase();
      if (/^(y|yes|true)$/.test(v)) return 'yes';
      if (/^(n|no|false)$/.test(v)) return 'no';
      if (/^(na|n\/a|not applicable)$/.test(v)) return 'na';
      return null;
    }
    case 'date': {
      const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(t);
      const uk = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(t);
      const [y, m, d] = iso ? [iso[1], iso[2], iso[3]] : uk ? [uk[3], uk[2].padStart(2, '0'), uk[1].padStart(2, '0')] : [];
      if (!y) return null;
      const dt = new Date(`${y}-${m}-${d}T12:00:00Z`);
      return Number.isNaN(dt.getTime()) || dt.toISOString().slice(0, 10) !== `${y}-${m}-${d}` ? null : `${y}-${m}-${d}`;
    }
    case 'long':
      return t.slice(0, 2000);
    default:
      return t.slice(0, 300);
  }
}

/** What to save: each proposed value checked against its field, blank fields only (unless `replace`). */
export function checkProposed(
  fields: TemplateField[],
  current: Record<string, unknown>,
  proposed: Proposed[],
  replace = false
): { fill: Checked[]; kept: { key: string; label: string }[]; rejected: Rejected[] } {
  const byKey = new Map(fields.map((f) => [f.key, f]));
  const fill: Checked[] = [];
  const kept: { key: string; label: string }[] = [];
  const rejected: Rejected[] = [];
  const seen = new Set<string>();
  for (const p of proposed) {
    const f = byKey.get(p.key);
    if (!f || seen.has(p.key)) continue;
    seen.add(p.key);
    if (blank(p.value)) continue;
    const v = fitValue(f, p.value);
    if (v === null) {
      rejected.push({ key: f.key, label: f.label, why: `"${String(p.value).slice(0, 60)}" doesn't fit this field (${f.kind}${f.options ? `: ${f.options.join(', ')}` : ''})` });
      continue;
    }
    if (!replace && !blank(current[f.key])) {
      kept.push({ key: f.key, label: f.label });
      continue;
    }
    fill.push({ key: f.key, label: f.label, value: v, evidence: String(p.evidence ?? '').slice(0, 200) });
  }
  return { fill, kept, rejected };
}

/** The fields of a form that a document could answer: asked questions, not ones the job fills itself. */
export function askableFields(sections: { type: string; fields?: TemplateField[] }[]): TemplateField[] {
  return sections.flatMap((s) => (s.type === 'fields' ? (s.fields ?? []) : [])).filter((f) => !f.calc);
}
