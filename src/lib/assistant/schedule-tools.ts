import 'server-only';
import type Anthropic from '@anthropic-ai/sdk';
import { entryFromInput, entryView, ENTRY_KINDS, type EntryRow } from '@/lib/booking/diary';
import { getBookingSettings } from '@/lib/booking/settings-server';
import { schemaReady } from '@/lib/schema-ready';
import { createAdminClient } from '@/lib/supabase/admin';
import { findPlaces } from '@/lib/prospectpv/server/osPlaces';
import { s } from './design-tools';
import { clashesIn, ownDiary } from './diary-tools';
import type { AssistantAction } from './tools';
import { addMinutes, hhmm, postcodeIn } from './schedule-pure';

/**
 * Metis books a list of appointments (read from a screenshot, a note or an email) into the user's own diary.
 * It is two steps on purpose: first a plan (nothing is saved) which the user checks, then the same list with confirmed true.
 * Postcodes are looked up from the street address and town, never made up: if one cannot be found it says so and the user is asked.
 */

const str = { type: 'string' } as const;
const nullable = (description: string) => ({ type: ['string', 'null'], description }) as const;

export const SCHEDULE_TOOLS: Anthropic.Tool[] = [
  {
    name: 'lookup_postcode',
    description: 'Find the postcode for a UK street address (include the town or area). Returns the matching addresses from Ordnance Survey. If nothing matches, say so and ask the user: never guess a postcode.',
    input_schema: { type: 'object', properties: { address: { ...str, description: 'e.g. "81 Woodlands Road, Glasgow".' } }, required: ['address'], additionalProperties: false },
  },
  {
    name: 'schedule_diary_entries',
    description:
      'Book several appointments in the user’s own diary at once (e.g. survey visits from a screenshot or an email). ALWAYS call it first with confirmed false: nothing is saved and you get back, per entry, the date, times, postcode and any clash in the diary. Show that list to the user plainly and wait for their yes (and answers to anything missing). Then call it again with the same entries and confirmed true. Never confirm without the user’s yes in this conversation. Times are UK, 24-hour HH:MM; read "2.30" at a survey as 14:30 and say so. Each entry needs a postcode (from the address, from lookup_postcode, or given by the user). Nobody else is invited or told.',
    input_schema: {
      type: 'object',
      properties: {
        confirmed: { type: 'boolean', description: 'false to preview, true to save.' },
        entries: {
          type: 'array',
          description: 'The appointments, in date and time order.',
          items: {
            type: 'object',
            properties: {
              title: { ...str, description: 'Short, e.g. "Survey: 81 Woodlands Road".' },
              kind: { type: 'string', enum: [...ENTRY_KINDS] },
              day: { ...str, description: 'YYYY-MM-DD (UK date).' },
              start: { ...str, description: 'HH:MM' },
              minutes: { type: ['integer', 'null'], description: 'Length in minutes, or null for the usual survey length.' },
              address: { ...str, description: 'Street address as given.' },
              postcode: nullable('The postcode, or null if not known (it is then looked up).'),
              town: nullable('Town or area, to help the lookup, or null.'),
              project_id: nullable('The customer’s opportunity id when known, or null.'),
            },
            required: ['title', 'kind', 'day', 'start', 'minutes', 'address', 'postcode', 'town', 'project_id'],
            additionalProperties: false,
          },
        },
      },
      required: ['confirmed', 'entries'],
      additionalProperties: false,
    },
  },
];
export const SCHEDULE_NAMES = new Set(SCHEDULE_TOOLS.map((t) => t.name));

type Plan = { n: number; title: string; day: string; start: string; end: string; address: string; postcode: string | null; problem?: string; clash?: string; duplicate?: boolean; row?: Record<string, unknown> };

const at = (iso: unknown) => new Date(String(iso)).toLocaleTimeString('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' });

export async function runScheduleTool(name: string, input: Record<string, unknown>, me: { id: string; name: string }, actions: AssistantAction[]): Promise<string> {
  if (name === 'lookup_postcode') {
    const q = s(input.address);
    if (q.length < 5) return 'Give the street address and the town.';
    try {
      const hits = await findPlaces(q);
      if (!hits.length) return 'No match found. Ask the user for the postcode: do not guess.';
      return JSON.stringify(hits.map((h) => ({ address: h.address, postcode: postcodeIn(h.address) })));
    } catch (e) {
      return `The address lookup is not available (${e instanceof Error ? e.message : 'error'}). Ask the user for the postcodes: do not guess.`;
    }
  }
  if (name !== 'schedule_diary_entries') return `Unknown tool ${name}`;
  if (!(await schemaReady()).booking) return 'The diary is not set up in HAP yet (supabase/survey-booking.sql).';
  const list = Array.isArray(input.entries) ? (input.entries as Record<string, unknown>[]) : [];
  if (!list.length) return 'No appointments were given.';
  if (list.length > 20) return 'That is a lot at once: do 20 or fewer at a time.';
  const settings = await getBookingSettings();
  const own = await ownDiary(me.id, settings);
  if ('error' in own) return own.error;
  const db = createAdminClient();

  const plans: Plan[] = [];
  for (const [i, e] of list.entries()) {
    const p: Plan = { n: i + 1, title: s(e.title), day: s(e.day), start: s(e.start), end: '', address: s(e.address), postcode: null };
    plans.push(p);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(p.day)) {
      p.problem = 'No valid date.';
      continue;
    }
    if (!hhmm(p.start)) {
      p.problem = 'No valid start time.';
      continue;
    }
    const mins = Number(e.minutes) > 0 ? Math.round(Number(e.minutes)) : settings.durations.solar;
    const end = addMinutes(p.start, mins);
    if (!end) {
      p.problem = 'It would run past midnight.';
      continue;
    }
    p.end = end;
    // The postcode: the one given, else one found in the address, else Ordnance Survey. Never invented.
    let pc = postcodeIn(s(e.postcode)) ?? postcodeIn(p.address);
    if (!pc && p.address) {
      try {
        const hits = await findPlaces([p.address, s(e.town)].filter(Boolean).join(', '));
        const codes = [...new Set(hits.map((h) => postcodeIn(h.address)).filter(Boolean))] as string[];
        if (codes.length === 1) pc = codes[0];
        else if (codes.length > 1) p.problem = `Could be more than one postcode (${codes.join(', ')}): ask the user which.`;
      } catch {
        /* reported below */
      }
    }
    p.postcode = pc;
    if (p.problem) continue;
    if (!pc) {
      p.problem = 'No postcode found: ask the user for it.';
      continue;
    }
    const made = await entryFromInput({ surveyor_key: own.key, kind: s(e.kind) || 'site_visit', title: p.title, all_day: false, where_kind: 'address', postcode: pc, address: p.address || null, project_id: s(e.project_id) || null, day: p.day, start: p.start, end }, null, settings);
    if ('error' in made) {
      p.problem = made.error;
      continue;
    }
    p.row = made.row;
    if (made.row.starts_at && made.row.ends_at) {
      const clash = await clashesIn(own.key, String(made.row.starts_at), String(made.row.ends_at));
      const startMs = new Date(String(made.row.starts_at)).getTime();
      const same = clash.filter((c) => String(c.title ?? '').trim().toLowerCase() === p.title.toLowerCase() && new Date(String(c.starts_at)).getTime() === startMs);
      if (clash.length && same.length === clash.length) p.duplicate = true;
      else if (clash.length) p.clash = clash.map((c) => `${c.title || c.kind} ${at(c.starts_at)}–${at(c.ends_at)}`).join(', ');
    }
  }
  // Two entries in this list that overlap each other.
  for (const a of plans) for (const b of plans) if (a.n < b.n && a.day === b.day && a.end && b.end && a.start < b.end && b.start < a.end) a.clash = [a.clash, `overlaps entry ${b.n}`].filter(Boolean).join('; ');

  const view = plans.map((p) => ({ n: p.n, title: p.title, day: p.day, start: p.start, end: p.end, address: p.address, postcode: p.postcode, problem: p.problem, clash: p.clash, already_in_diary: p.duplicate }));
  if (input.confirmed !== true) {
    const ok = plans.every((p) => !p.problem);
    return JSON.stringify({
      saved: false,
      ready_to_book: ok && plans.every((p) => !p.clash),
      plan: view,
      next: ok
        ? 'Show this list to the user (day, time, address, postcode, length) and ask them to confirm. Mention any clash or assumption (such as the length of each visit). Only then call again with confirmed true.'
        : 'Some entries have a problem: ask the user, fix the entries, and preview again. Nothing was saved.',
    });
  }
  if (plans.some((p) => p.problem || p.clash)) {
    return JSON.stringify({ saved: false, plan: view, next: 'Nothing was saved because an entry has a problem or a clash. Tell the user; leave out or re-time the clashing ones, and only double-book if they say so.' });
  }

  const saved: string[] = [];
  for (const p of plans) {
    if (p.duplicate || !p.row) continue;
    const { data, error } = await db.from('diary_entries').insert({ ...p.row, created_by: me.id }).select('*').single();
    if (error || !data) return JSON.stringify({ saved, failed_at: p.n, error: error?.message ?? 'no row', note: 'The ones before it were saved. Tell the user which.' });
    const v = entryView(data as EntryRow);
    saved.push(`${v.day} ${v.start}–${v.end} ${v.title}`);
  }
  if (saved.length) actions.push({ kind: 'diary', label: `Diary: ${saved.length} appointment${saved.length === 1 ? '' : 's'} added`, href: '/admin/surveys', detail: saved });
  return JSON.stringify({
    saved: true,
    added: saved,
    already_in_diary: plans.filter((p) => p.duplicate).map((p) => `${p.day} ${p.start} ${p.title}`),
    note: 'They are in the user’s own diary; HAP’s calendar sync copies them to Outlook. No one else was invited or told.',
  });
}
