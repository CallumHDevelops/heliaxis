/**
 * What each of the pack's own documents is made from (SPEC 4.5), worked out from the job's facts:
 * the covering letter, warranty, completion sign-off, G98 data sheet, G99 data sheet, solar estimate
 * and shading, maintenance schedule and plan, the system summary, the switching-off page and the
 * payment receipt. Each either has everything it needs (its inputs, hashed by the server to spot changes) or
 * says what it's missing or waiting for, in the office's words. Nothing is guessed: a value the job
 * hasn't got stays out, and if the document needs it, it isn't made (D14, "never invent").
 *
 * Pure, so scripts/test-handover-*.mjs build the same inputs from fixtures that the server builds
 * from the database.
 */
import type { Design } from '../site/design';
import { MCS_NOTE, mcsTable, type McsSection } from '../quotes/mcs';
import type { ProposalOption } from '../quotes/types';
import { signedStatement, summaryStandards, SUMMARY_DECLARATIONS } from '../site/declaration';
import { MIS3002_NOTES } from '../site/fixed/mis3002';
import { approved, DRAFTS, warrantyReady, type DraftKey, type HandoverSettings, type ScheduleRow } from './settings-shared';
import { contentsGroups, type Fix, type SlotCode, type SlotView, type Tech } from './slots';

/* ── The facts (the server reads them from the database: facts.ts) ──────── */

/** A customer's signature for one document: on the electrician's phone (P15) or in their portal (C2). */
export type CustomerSig = { name: string; signed_at: string; path: string; via: 'phone' | 'portal'; declaration?: string | null };
/** The office's design signature on the system summary (HX-HO-02): signed for it, or the EIC's design part (the same person on the same job). */
export type OfficeSig = { name: string; signed_at: string; path: string; by: string | null };
/** A payment recorded against the job (crm_payments), typed from the invoice. */
export type Payment = { id: string; kind: 'stage' | 'final' | 'other'; amount_pence: number; paid_on: string; method: 'card' | 'bank_transfer' | 'other'; reference: string | null };
export type LibraryKind = 'datasheet' | 'manual' | 'warranty' | 'procedure' | 'guide';
/** Per model in a library item: the ENA product ID and the service interval with where it came from (both typed from the manufacturer's papers). */
export type ModelDetails = { ena_id?: string; interval?: { every: string; source: string }; aliases?: string[] };
export type LibraryItem = {
  id: string;
  name: string;
  kind: LibraryKind | null;
  models: string[];
  slot: string | null;
  technologies: string[];
  every_pack: boolean;
  details: Record<string, ModelDetails>;
  storage_path: string;
  compact_path: string | null;
  mime: string | null;
  size: number | null;
};
export type Equipment = { what: string; tech: Tech; model: string | null; count: number | null; rating: string | null; serials: string[] };

/** The office's own data on an item (handover_slots.data). */
export type SlotData = {
  /** The completion sign-off (HX-HO-08), the G98 notice (HX-HO-15): signed in the customer's portal. */
  customer?: CustomerSig;
  /** The system summary (HX-HO-02): the design part, signed in the office. */
  design?: OfficeSig;
  /** Typed values: the maintenance plan as agreed, where the switches are, the system summary's overrides, the G98 isolator. */
  values?: Record<string, string>;
  /** The completion sign-off: anything still to put right, with the date it will be done by. */
  outstanding?: { text: string; by: string | null }[];
  /** HX-HO-16: which G99 paper each document is. */
  parts?: Record<string, string>;
  /** HX-HO-14: the OpenSolar proposal's chosen option, read from a proposal uploaded on the Handover tab. */
  opensolar?: Record<string, unknown>;
  /** Set by the document store: newer inputs than the version the customer has. */
  stale?: { key: string; hash: string; at: string };
};

export type SystemFacts = {
  kwp: number | null;
  panel_count: number | null;
  panel_model: string | null;
  inverter_model: string | null;
  inverter_kw: number | null;
  battery_model: string | null;
  battery_kwh: number | null;
  ev_charger_model: string | null;
  heat_pump_model: string | null;
  heat_pump_kw: number | null;
  mpan: string | null;
  export_limit_kw: number | null;
  monitoring: string | null;
};

export type ElectricianFacts = {
  name: string;
  company: string | null;
  status: string;
  signedAt: string | null;
  /** The UK day they signed. */
  signedOn: string | null;
  /** EF_SIG's image in crm-docs. */
  signaturePath: string | null;
  /** The pack's answers (values only). */
  values: Record<string, unknown>;
  customer: Partial<Record<'completion' | 'g98', CustomerSig>>;
  partPBy: 'self' | 'heliaxis' | null;
  /** The electrical certificate's reference (the EIC's, or their own scheme's number). */
  certRef: string | null;
  /** "10 years", from the EIC. */
  nextInspection: string | null;
  /** What they signed (site_signoffs.declaration): the summary prints its "Installed, inspected and tested by" part from it. */
  declaration?: string | null;
  /** What the certificate still waits for from the office ("Sign the EIC’s design part…"), from site/handover-facts.ts. */
  certWaits?: string | null;
  /** The certificate's route ('eic', 'eic_single', 'meiwc', 'own'), from site/handover-facts.ts. */
  certRoute?: string | null;
  /** The EIC's design part as the office signed it (site/handover-facts.ts): the system summary's design signature too. */
  design?: OfficeSig | null;
};

export type HandoverFacts = {
  /** YYYY-MM-DD, UK. */
  today: string;
  job: {
    id: string;
    ref: string | null;
    title: string;
    stage: string;
    products: string[];
    /** The site address, one line per part (street, town… then the postcode). */
    addressLines: string[];
    postcode: string | null;
    /** The install days (YYYY-MM-DD), first to last. */
    installDays: string[];
    commissionedOn: string | null;
    handedOverOn: string | null;
    dno: { route: string | null; /** Set when the route was worked out from the inverter size, not chosen: "5 kW inverter". */ routeFrom?: string; status: string | null; ref: string | null; submittedAt: string | null; notified: boolean };
    deposit: { amount: number | null; paidAt: string | null; ref: string | null };
  };
  customer: { name: string; first: string; email: string | null; phone: string | null };
  /** Whoever looks after the job (signs the cover letter). */
  owner: { name: string | null };
  system: SystemFacts;
  design: Design;
  paperwork: Record<string, string>;
  electrician: ElectricianFacts | null;
  data: Partial<Record<SlotCode, SlotData>>;
  /** The job's library items (matched by model, plus the ones in every pack). */
  library: LibraryItem[];
  payments: Payment[];
  /** The OpenSolar design's figures (ProposalOption): uploaded on the Handover tab, else from the job's quote. Null: none. */
  opensolar: Record<string, unknown> | null;
  /** From the solar survey: what shades the roof, and the sun-path photo. */
  survey: { shading: string[]; sunPath: string | null };
  /** Pack items with a current document (HX-PV-02, HX-BAT-01…): for the system summary's records. */
  made: string[];
  settings: HandoverSettings;
};

/* ── Small helpers ───────────────────────────────────────────────────────── */

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
/** "3 November 2026". */
export const longDay = (ymd: string) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
};
/** "3 and 4 November 2026", "30 October to 2 November 2026". */
export function daysWords(days: string[]): string | null {
  if (!days.length) return null;
  if (days.length === 1) return longDay(days[0]);
  const [a, b] = [days[0], days.at(-1)!];
  const sameMonth = a.slice(0, 7) === b.slice(0, 7);
  const first = sameMonth ? String(Number(a.slice(8, 10))) : longDay(a).replace(/ \d{4}$/, a.slice(0, 4) === b.slice(0, 4) ? '' : ` ${a.slice(0, 4)}`);
  return `${first}${days.length === 2 ? ' and ' : ' to '}${longDay(b)}`;
}
const num = (n: number | null | undefined, dp = 2) => (n === null || n === undefined ? null : Number(n.toFixed(dp)).toLocaleString('en-GB'));
const has = (f: HandoverFacts, t: Tech) => f.job.products.includes(t);
const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
const val = (f: HandoverFacts, slot: SlotCode, key: string) => str(f.data[slot]?.values?.[key]);
export const siteAddress = (f: HandoverFacts) => f.job.addressLines.join(', ');
/** "the battery system class, the estimated performance". */
const list = (xs: string[]) => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

/** Serial numbers captured on site for one scan key (confirmed ones only; "couldn't read it" left out). */
function serialsOf(values: Record<string, unknown> | undefined, key: string): string[] {
  const v = values?.[key];
  return Array.isArray(v) ? (v as { s?: unknown; unread?: boolean }[]).filter((x) => x && typeof x.s === 'string' && !x.unread).map((x) => String(x.s)) : [];
}

/** The job's equipment, from Job details and the serials the trades scanned. Missing models stay null. */
export function equipmentOf(f: HandoverFacts): Equipment[] {
  const s = f.system;
  const v = f.electrician?.values;
  const out: Equipment[] = [];
  if (has(f, 'solar')) {
    // No panel serials: the roofer doesn't scan them (owner, 21 Oct).
    out.push({ what: 'Solar panels', tech: 'solar', model: s.panel_model, count: s.panel_count, rating: s.kwp ? `${num(s.kwp, 3)} kWp` : null, serials: [] });
    out.push({ what: 'Inverter', tech: 'solar', model: s.inverter_model, count: null, rating: s.inverter_kw ? `${num(s.inverter_kw)} kW` : null, serials: serialsOf(v, 'SN_INV') });
    if (f.design.optimisers) out.push({ what: 'Optimisers', tech: 'solar', model: f.design.optimiser_model, count: serialsOf(v, 'SN_OPT').length || null, rating: null, serials: serialsOf(v, 'SN_OPT') });
  }
  if (has(f, 'battery')) {
    out.push({ what: 'Battery', tech: 'battery', model: s.battery_model, count: null, rating: s.battery_kwh ? `${num(s.battery_kwh)} kWh usable` : null, serials: serialsOf(v, 'SN_BAT') });
    const binv = serialsOf(v, 'SN_BINV');
    if (binv.length) out.push({ what: 'Battery inverter', tech: 'battery', model: null, count: null, rating: null, serials: binv });
  }
  if (has(f, 'ev')) out.push({ what: 'EV charger', tech: 'ev', model: s.ev_charger_model, count: null, rating: null, serials: serialsOf(v, 'SN_EV') });
  if (has(f, 'heatpump')) out.push({ what: 'Heat pump', tech: 'heatpump', model: s.heat_pump_model, count: null, rating: s.heat_pump_kw ? `${num(s.heat_pump_kw)} kW` : null, serials: serialsOf(v, 'SN_HP') });
  return out;
}

/** "12 × JA Solar JAM54S30 solar panels (5.28 kWp)": what was installed, in plain words, from what's recorded. */
export function installedLines(f: HandoverFacts): string[] {
  return equipmentOf(f)
    .filter((e) => e.model || e.rating)
    .map((e) => {
      const what = e.model ? `${e.model} ${e.what === 'Solar panels' ? 'solar panels' : e.what.toLowerCase()}` : e.what;
      const n = e.count && e.count > 1 ? `${e.count} × ` : '';
      return `${n}${what}${e.rating ? ` (${e.rating})` : ''}`;
    });
}

/** Product models on the job (for the library: switching off, product manuals). */
export const modelsOf = (f: HandoverFacts) => [...new Set(equipmentOf(f).map((e) => e.model).filter((m): m is string => !!m))];

/** The electrical certificate's reference: the electrician's, or the office's typed one. */
const certRef = (f: HandoverFacts) => val(f, 'HX-HO-02', 'cert_ref') ?? f.electrician?.certRef ?? null;

/* ── What each document is made from ─────────────────────────────────────── */

export type Made<I> = { ok: true; input: I } | { ok: false; state: 'missing' | 'waiting'; why: string; fix?: Fix; due?: string | null };
const missing = (why: string, fix?: Fix): Made<never> => ({ ok: false, state: 'missing', why, fix });
const waiting = (why: string, fix?: Fix): Made<never> => ({ ok: false, state: 'waiting', why, fix });
const electricianFirst = (f: HandoverFacts) => (f.electrician?.name ? f.electrician.name.split(/\s+/)[0] : null);
const waitElectrician = (f: HandoverFacts) => waiting(electricianFirst(f) ? `Waiting for ${electricianFirst(f)} (electrician) to sign off.` : 'Waiting for the electrician to sign off.');
const signed = (f: HandoverFacts) => !!f.electrician?.signedAt;

/**
 * Every document's header: the job, the customer, the site. `variant` 'print' makes the ink saver on
 * request (the documents kit's Variant); it's never part of what's made and hashed here, so the stored
 * copy is always the digital one.
 */
export type JobHead = { ref: string | null; issued: string; customer: string; address: string[]; postcode: string | null; variant?: 'digital' | 'print' };
const head = (f: HandoverFacts): JobHead => ({ ref: f.job.ref, issued: f.today, customer: f.customer.name, address: f.job.addressLines, postcode: f.job.postcode });

/** HX-HO-01: the covering letter. */
export type CoverInput = JobHead & {
  first: string;
  installed: string[];
  contents: { group: string; items: { title: string; status: string }[] }[];
  refs: [string, string][];
  next: string[];
  owner: string | null;
};

/** How each item reads in the cover letter's contents. */
function coverStatus(v: SlotView): string {
  if (v.state === 'complete' || v.state === 'stale') return 'Enclosed';
  if (v.code === 'HX-HO-03') return 'To follow: we register it with MCS within 10 working days of switching your system on';
  if (v.code === 'HX-HO-07') return 'To follow, once the MCS certificate is registered';
  if (v.code === 'HX-HO-05') return 'To follow from Building Control';
  if (v.code === 'HX-HO-18') return 'To follow with your final invoice';
  if (v.code === 'HX-HO-08') return 'To follow, once you’ve signed it';
  return 'To follow';
}

export function coverInput(f: HandoverFacts, views: SlotView[]): Made<CoverInput> {
  if (!approved(f.settings, 'cover')) return missing('Approve the covering letter wording in CRM settings.', 'settings');
  const items = views.filter((v) => !v.hidden && v.state !== 'na' && v.code !== 'HX-HO-01');
  const p = f.paperwork;
  const refs: [string, string][] = [];
  if (p.mcs_cert_no) refs.push(['MCS certificate', p.mcs_cert_no]);
  const cert = certRef(f);
  if (cert) refs.push(['Electrical certificate', cert]);
  if (f.job.dno.ref) refs.push(['DNO reference', f.job.dno.ref]);
  if (p.building_regs_ref) refs.push(['Building Control', p.building_regs_ref]);
  if (p.ibg_ref) refs.push(['Guarantee', [p.ibg_provider || IBG_PROVIDER, p.ibg_ref].join(' · ')]);
  const next: string[] = [];
  if (has(f, 'solar'))
    next.push('Apply for the Smart Export Guarantee (SEG) with an energy supplier, so you’re paid for the electricity you export. They’ll ask for your MCS certificate and your export MPAN (your supplier can tell you this).');
  next.push(f.system.monitoring ? `Download the ${f.system.monitoring} app, so you can see what your system is doing.` : 'Download your system’s monitoring app, so you can see what it’s doing. We’ll help you set it up.');
  next.push('Keep this pack safe: you may need it if you sell your home.');
  return {
    ok: true,
    input: {
      ...head(f),
      first: f.customer.first,
      installed: installedLines(f),
      contents: contentsGroups(items).map((g) => ({ group: g.title, items: g.items.map((v) => ({ title: v.title, status: coverStatus(v) })) })),
      refs,
      next,
      owner: f.owner.name,
    },
  };
}

/** HX-HO-06: the workmanship warranty, from the owner's term and wording. */
export type WarrantyInput = JobHead & { years: number; start: string; startRule: string; text: string; backedBy: string | null; installed: string[] };
export function warrantyInput(f: HandoverFacts): Made<WarrantyInput> {
  const s = f.settings;
  if (!warrantyReady(s)) return missing('Set the warranty term, start and wording in CRM settings, or upload your own.', 'settings');
  // Switched on: the commissioning date on Job details, else the day the electrician signed it off.
  const start = s.warrantyStart === 'commissioning' ? (f.job.commissionedOn ?? f.electrician?.signedOn ?? null) : f.job.handedOverOn;
  if (!start)
    return s.warrantyStart === 'commissioning'
      ? missing('Add the switch-on (commissioning) date: the warranty is dated from it.', 'commissioned')
      : waiting('Dated when the pack goes to the customer.');
  const p = f.paperwork;
  return {
    ok: true,
    input: {
      ...head(f),
      years: s.warrantyYears!,
      start,
      startRule: s.warrantyStart,
      text: s.warrantyText,
      backedBy: `${p.ibg_provider || IBG_PROVIDER} insurance-backed guarantee${p.ibg_ref ? `, policy ${p.ibg_ref}` : ' (policy number to follow)'}`,
      installed: installedLines(f),
    },
  };
}

/** HX-HO-08: the completion sign-off, with the customer's own signature. */
export type CompletionInput = JobHead & {
  installDays: string | null;
  commissionedOn: string | null;
  done: string[];
  outstanding: { text: string; by: string | null }[];
  declaration: string;
  signature: CustomerSig;
  installer: string | null;
};
export function completionInput(f: HandoverFacts): Made<CompletionInput> {
  if (!approved(f.settings, 'completion')) return missing('Approve the completion sign-off wording in CRM settings.', 'settings');
  if (!signed(f) && !f.job.commissionedOn) return f.electrician ? waitElectrician(f) : waiting('After the system is switched on.', 'commissioned');
  const sig = f.data['HX-HO-08']?.customer ?? f.electrician?.customer.completion;
  if (!sig) return waiting(`Waiting for ${f.customer.first || 'the customer'} to sign (on the electrician’s phone or in their portal).`);
  return {
    ok: true,
    input: {
      ...head(f),
      installDays: daysWords(f.job.installDays),
      commissionedOn: f.job.commissionedOn,
      done: installedLines(f),
      outstanding: f.data['HX-HO-08']?.outstanding ?? [],
      declaration: sig.declaration || DRAFTS.completion.text.replace('{address}', siteAddress(f) || 'my home'),
      signature: sig,
      installer: f.electrician ? [f.electrician.name, f.electrician.company].filter(Boolean).join(', ') : null,
    },
  };
}

/** The G98 data sheet beside HX-HO-15 (until Form B's own layout and wording are copied in, D14): the values in the form's order, for copying. */
export type G98Input = JobHead & {
  phone: string | null;
  email: string | null;
  mpan: string;
  isolator: string | null;
  devices: { what: string; model: string | null; installed: string; kw: string | null; kwh: string | null; ena: string | null; serials: string[] }[];
  signature: CustomerSig | null;
};
function enaFor(f: HandoverFacts, model: string | null): string | null {
  if (!model) return null;
  const k = model.toLowerCase().replace(/[\s\-_–—]+/g, '');
  for (const l of f.library) for (const [m, d] of Object.entries(l.details ?? {})) if (m.toLowerCase().replace(/[\s\-_–—]+/g, '') === k && d.ena_id) return d.ena_id;
  return null;
}
export function g98Input(f: HandoverFacts): Made<G98Input> {
  if (!f.job.commissionedOn) return f.electrician && !signed(f) ? waitElectrician(f) : waiting('After the system is switched on.', 'commissioned');
  if (!f.system.mpan) return missing('Add the MPAN on Job details.', 'job');
  const devices = equipmentOf(f)
    .filter((e) => e.what === 'Inverter' || e.what === 'Battery' || e.what === 'Battery inverter')
    .map((e) => ({
      what: e.what === 'Inverter' ? 'Solar PV inverter' : e.what === 'Battery' ? 'Battery storage' : 'Battery inverter',
      model: e.model,
      installed: f.job.commissionedOn!,
      kw: e.what === 'Inverter' && f.system.inverter_kw ? `${num(f.system.inverter_kw)} kW` : e.what === 'Battery' && f.design.battery_kw ? `${num(f.design.battery_kw)} kW` : null,
      kwh: e.what === 'Battery' && f.system.battery_kwh ? `${num(f.system.battery_kwh)} kWh` : null,
      ena: enaFor(f, e.model),
      serials: e.serials,
    }));
  return {
    ok: true,
    input: {
      ...head(f),
      phone: f.customer.phone,
      email: f.customer.email,
      mpan: f.system.mpan,
      isolator: val(f, 'HX-HO-15', 'isolator') ?? str(f.electrician?.values.g98_isolator) ?? null,
      devices,
      signature: f.data['HX-HO-15']?.customer ?? f.electrician?.customer.g98 ?? null,
    },
  };
}

/** The G99 data sheet (an office helper beside HX-HO-16: never in the customer's pack). */
export type G99Input = JobHead & { phone: string | null; email: string | null; mpan: string | null; exportLimit: string | null; dnoRef: string | null; devices: G98Input['devices'] };
export function g99Input(f: HandoverFacts): Made<G99Input> {
  const devices = equipmentOf(f)
    .filter((e) => e.what === 'Inverter' || e.what === 'Battery')
    .map((e) => ({
      what: e.what === 'Inverter' ? 'Solar PV inverter' : 'Battery storage',
      model: e.model,
      installed: f.job.commissionedOn ?? '',
      kw: e.what === 'Inverter' && f.system.inverter_kw ? `${num(f.system.inverter_kw)} kW` : e.what === 'Battery' && f.design.battery_kw ? `${num(f.design.battery_kw)} kW` : null,
      kwh: e.what === 'Battery' && f.system.battery_kwh ? `${num(f.system.battery_kwh)} kWh` : null,
      ena: enaFor(f, e.model),
      serials: e.serials,
    }));
  return {
    ok: true,
    input: {
      ...head(f),
      phone: f.customer.phone,
      email: f.customer.email,
      mpan: f.system.mpan,
      exportLimit: f.system.export_limit_kw != null ? `${num(f.system.export_limit_kw)} kW` : null,
      dnoRef: f.job.dno.ref,
      devices,
    },
  };
}

/** HX-HO-10: the solar estimate, shading and care, from the design. The handover never works an estimate out. */
export type ShadingInput = JobHead & { kwh: number; shade: number; note: string; shadingNote: string | null; shading: string[]; sunPath: string | null; source: string };
export function shadingInput(f: HandoverFacts, notes = MIS3002_NOTES): Made<ShadingInput> {
  const need = [f.design.est_kwh_year === null && 'the estimated generation', f.design.shade_factor === null && 'the shade factor'].filter(Boolean) as string[];
  if (need.length) return missing(`Add ${list(need)} from the design.`, 'estimate');
  if (!notes.verified) return missing('MIS 3002’s estimate wording has to be copied into the app first. Until then, upload your own estimate page.', 'upload');
  return {
    ok: true,
    input: {
      ...head(f),
      kwh: f.design.est_kwh_year!,
      shade: f.design.shade_factor!,
      note: notes.importantNote,
      shadingNote: f.design.shade_factor! < 1 ? notes.shadingNote : null,
      shading: f.survey.shading,
      sunPath: f.survey.sunPath,
      source: `${notes.source} ${notes.issue}`,
    },
  };
}

/** HX-HO-14: the system design calculations: the OpenSolar design's MCS performance table, in our layout. */
export type CalcsInput = JobHead & { option: string | null; sections: McsSection[]; note: string; equipment: [string, string][] };
export function calcsInput(f: HandoverFacts): Made<CalcsInput> {
  const o = f.opensolar;
  if (!o) return missing('Upload the OpenSolar proposal: the calculations are made from its performance table. Or upload your own calculations.', 'opensolar');
  const sections = mcsTable(o as ProposalOption);
  if (!sections.length) return missing('The OpenSolar proposal had no performance table in it. Upload one that has, or your own calculations.', 'opensolar');
  const s = (k: string) => (typeof o[k] === 'string' && (o[k] as string).trim() ? (o[k] as string).trim() : null);
  const n = (k: string) => (typeof o[k] === 'number' ? (o[k] as number) : null);
  const equipment: [string, string][] = [];
  if (n('panelCount') || s('panelModel')) equipment.push(['Panels', [n('panelCount') ? `${n('panelCount')} ×` : null, s('panelBrand'), s('panelModel'), n('panelWatts') ? `(${n('panelWatts')} W)` : null].filter(Boolean).join(' ')]);
  if (s('inverterModel')) equipment.push(['Inverter', [n('inverterCount') && n('inverterCount')! > 1 ? `${n('inverterCount')} ×` : null, s('inverterBrand'), s('inverterModel'), n('inverterKw') ? `(${n('inverterKw')} kW)` : null].filter(Boolean).join(' ')]);
  if (s('batteryModel')) equipment.push(['Battery', [s('batteryBrand'), s('batteryModel'), n('batteryUsableKwh') ? `(${n('batteryUsableKwh')} kWh usable)` : null].filter(Boolean).join(' ')]);
  return { ok: true, input: { ...head(f), option: s('name'), sections, note: MCS_NOTE, equipment } };
}

/** HX-HO-11: the maintenance schedule. Every interval from somewhere real, or "as the maker's manual says". */
export type ScheduleInput = JobHead & { rows: { item: string; check: string; who: string; often: string; source: string }[] };
export const MANUAL_SAYS = 'As the maker’s manual says (see Product manuals and warranties)';
export function scheduleInput(f: HandoverFacts): Made<ScheduleInput> {
  const rows: ScheduleInput['rows'] = [];
  const next = f.electrician?.nextInspection ?? null;
  rows.push({
    item: 'Electrical installation',
    check: 'Periodic inspection and test of the new circuits',
    who: 'An electrician',
    often: next ? `Within ${next}` : 'As your Electrical Installation Certificate says',
    source: 'Electrical Installation Certificate',
  });
  for (const e of equipmentOf(f)) {
    if (e.tech !== 'solar' && e.tech !== 'battery') continue;
    let found: { every: string; source: string } | null = null;
    if (e.model) {
      const k = e.model.toLowerCase().replace(/[\s\-_–—]+/g, '');
      for (const l of f.library)
        for (const [m, d] of Object.entries(l.details ?? {})) if (!found && d.interval && m.toLowerCase().replace(/[\s\-_–—]+/g, '') === k) found = d.interval;
    }
    rows.push({
      item: e.model ? `${e.what} (${e.model})` : e.what,
      check: e.what === 'Solar panels' ? 'Look for damage, dirt or loose cables (from the ground)' : e.what === 'Battery' ? 'Check it’s charging and discharging in the app' : 'Check it shows no faults',
      who: e.what === 'Solar panels' || e.what === 'Battery' ? 'You' : 'You, then us if there’s a fault',
      often: found ? found.every : MANUAL_SAYS,
      source: found ? found.source : 'Manufacturer',
    });
  }
  for (const r of f.settings.scheduleRows as ScheduleRow[]) rows.push({ ...r, who: r.who || 'Heliaxis', source: 'Heliaxis' });
  return { ok: true, input: { ...head(f), rows } };
}

/** HX-HO-12: the maintenance plan, in the owner's words with the values typed exactly as quoted. */
export const AGREEMENT_FIELDS: { key: string; label: string; hint?: string }[] = [
  { key: 'plan', label: 'The plan', hint: 'Its name, as on the quote' },
  { key: 'included', label: 'What’s included' },
  { key: 'visits', label: 'Visits', hint: 'e.g. One a year' },
  { key: 'price', label: 'Price', hint: 'Exactly as quoted' },
  { key: 'starts', label: 'Starts' },
  { key: 'cancel', label: 'How to cancel' },
];
export type AgreementInput = JobHead & { text: string; values: { label: string; value: string }[] };
export function agreementInput(f: HandoverFacts): Made<AgreementInput> {
  if (!f.settings.maintenanceText) return missing('Add your maintenance plan wording in CRM settings.', 'settings');
  const gaps = AGREEMENT_FIELDS.filter((x) => !val(f, 'HX-HO-12', x.key));
  if (gaps.length) return missing(`Type the plan’s details exactly as agreed: ${list(gaps.map((g) => g.label.toLowerCase()))}.`, 'values');
  return { ok: true, input: { ...head(f), text: f.settings.maintenanceText, values: AGREEMENT_FIELDS.map((x) => ({ label: x.label, value: val(f, 'HX-HO-12', x.key)! })) } };
}

/** What the office can type for the system summary (Summary details): only what the job doesn't already say. */
export const SUMMARY_FIELDS: { key: string; label: string; hint: string; options?: { key: string; label: string }[] }[] = [
  {
    key: 'kind',
    label: 'New installation or re-test?',
    hint: 'Only if the electrician didn’t answer.',
    options: [
      { key: 'initial', label: 'New installation' },
      { key: 'periodic', label: 'Re-test of an existing system' },
    ],
  },
  { key: 'cert_ref', label: 'Electrical certificate number', hint: 'Only if the electrician’s certificate isn’t in the app.' },
  { key: 'p_loc', label: 'Where the panels are', hint: 'The roof faces, for example “Rear roof, south-west”. Leave empty to use the design’s.' },
  { key: 'p_desc', label: 'Solar: what was fitted', hint: 'Leave empty to use the job’s products.' },
  { key: 'e_desc', label: 'Battery: what was fitted', hint: 'Leave empty to use the job’s products.' },
  { key: 'circuits', label: 'Which circuits were tested', hint: 'Leave empty to use the electrician’s answer.' },
  { key: 'comments', label: 'Notes for the customer', hint: 'Printed under the next inspection. Leave empty for none.' },
];

/** One row of the summary's "Records behind this summary": the record, its code, its reference, and whether it's in the pack. */
export type SummaryRecord = { record: string; code: string; ref: string; inPack: boolean };

/** HX-HO-02, the system summary and sign-off (WORDING-SPEC 7.4). */
export type SummaryInput = JobHead & {
  kind: 'initial' | 'periodic';
  /** The day it was tested and switched on (or re-tested). */
  testDate: string;
  /** "MCS MIS 3002 (solar PV) and MCS MIS 3012 (battery storage)": the standards that apply to this job. */
  standards: string;
  pv: { desc: string; kwp: number; location: string; est: number; circuits: string | null } | null;
  battery: { desc: string; cls: number; island: boolean | null; maxKw: number; usableKwh: number } | null;
  records: SummaryRecord[];
  /** "Within 10 years, as recommended on the electrical certificate". */
  next: string;
  comments: string | null;
  /** The electrician's sign-off, with declaration (b) as they signed it (WORDING-SPEC 0.7). */
  electrician: { name: string; company: string | null; at: string; path: string; statement: string };
  design: OfficeSig;
};

/** "10 years" → "Within 10 years". */
const within = (n: string) => `Within ${n}`;

export function summaryInput(f: HandoverFacts): Made<SummaryInput> {
  const e = f.electrician;
  if (!e?.signedAt || !e.signaturePath) return e ? waitElectrician(f) : missing('Add the electrician on the Site tab: the system summary is signed with their sign-off.', 'site');
  const v = e.values;
  const s = f.system;
  const d = f.design;
  const battery = has(f, 'battery');
  const solar = has(f, 'solar');
  const maxKw = d.battery_kw ?? (typeof v.hos_bat_kw === 'number' ? v.hos_bat_kw : null);
  const need: string[] = [];
  if (battery) {
    if (d.eess_class === null) need.push('the battery system class');
    if (maxKw === null) need.push('the battery’s maximum output');
    if (!s.battery_kwh) need.push('the battery’s usable storage');
  }
  if (solar) {
    if (!s.kwp) need.push('the system size (kWp)');
    if (d.est_kwh_year === null) need.push('the estimated generation');
    if (!d.roof_faces && !val(f, 'HX-HO-02', 'p_loc')) need.push('the roof faces');
  }
  if (need.length) return missing(`Needs ${list(need)} on Job details.`, 'job');
  const made = new Set(f.made);
  if (battery && (!made.has('HX-BAT-01') || !made.has('HX-BAT-02'))) return waiting('Waiting for the battery records from the electrician’s sign-off.');
  if (solar && !made.has('HX-PV-02')) return waiting('Waiting for the string test results from the electrician’s sign-off.');
  const ref = f.job.ref ?? 'HX';
  const cert = certRef(f);
  if (solar && !cert) return missing('Needs the electrical certificate’s number: it’s on the EIC.', 'values');
  const kindRaw = val(f, 'HX-HO-02', 'kind') ?? str(v.hos_kind);
  if (kindRaw !== 'initial' && kindRaw !== 'periodic') return missing('Say whether it’s a new installation or a re-test.', 'values');
  // The electrician's, the office's, or the string tests' strings with the electrical certificate's circuits (site/handover-facts.ts): never printed "Not answered".
  const circuits = val(f, 'HX-HO-02', 'circuits') ?? str(v.hos_circuits);
  if (solar && !circuits) return missing('Say which circuits were tested (Summary details): the electrician didn’t, and the electrical certificate doesn’t list them.', 'values');
  // The EIC made in the app gives the next inspection once its design part is signed.
  if (e.certWaits && !e.nextInspection) return missing(e.certWaits, 'site');
  const next = e.nextInspection ? `${within(e.nextInspection)}, as recommended on the electrical certificate` : f.settings.nextInspectionYears ? `${within(`${f.settings.nextInspectionYears} years`)}, as Heliaxis recommends` : null;
  if (!next) return missing('Set the next inspection (years) in CRM settings: the electrical certificate doesn’t give one.', 'settings');
  // One office signature for the design: the summary's own, or the EIC's design part (the same person, the same job).
  const design = f.data['HX-HO-02']?.design ?? e.design ?? null;
  if (!design) return missing('Sign the design part.', 'sign-design');
  const optimisers = equipmentOf(f).find((x) => x.what === 'Optimisers');
  const panels = s.panel_model ? `${s.panel_count ? `${s.panel_count} × ` : ''}${s.panel_model}${s.kwp ? ` (${num(s.kwp, 3)} kWp)` : ''}` : null;
  const opt = optimisers ? [optimisers.count ? `${optimisers.count} ×` : null, optimisers.model, 'optimisers'].filter(Boolean).join(' ') : null;
  const pvDesc = val(f, 'HX-HO-02', 'p_desc') ?? [panels, s.inverter_model, opt].filter(Boolean).join(', ');
  const eDesc = val(f, 'HX-HO-02', 'e_desc') ?? [s.battery_model ? `${s.battery_model}${s.battery_kwh ? ` (${num(s.battery_kwh)} kWh usable)` : ''}` : null, solar ? null : s.inverter_model].filter(Boolean).join(', ');
  if ((solar && !pvDesc) || (battery && !eDesc)) return missing('Needs the product models on Job details (or type the descriptions).', 'job');
  const island = typeof v.eess_backup === 'string' ? v.eess_backup === 'yes' : (d.battery_backup ?? null);
  // The records behind it: the certificate's schedules, then each site record that applies.
  const certNo = cert ?? 'To follow';
  const inPack = (code: string) => made.has(code);
  const records: SummaryRecord[] = [];
  if (solar || battery) {
    if (e.certRoute === 'meiwc') records.push({ record: 'Minor works certificate', code: 'HX-HO-04', ref: certNo, inPack: inPack('HX-HO-04') });
    else
      records.push(
        { record: 'Inspection schedule, on the electrical certificate', code: 'HX-HO-04', ref: certNo, inPack: inPack('HX-HO-04') },
        { record: 'Test results, on the electrical certificate', code: 'HX-HO-04', ref: certNo, inPack: inPack('HX-HO-04') }
      );
  }
  if (solar)
    records.push(
      { record: 'Solar PV inspection record', code: 'HX-PV-01', ref, inPack: inPack('HX-PV-01') },
      { record: 'Solar PV string test results', code: 'HX-PV-02', ref, inPack: inPack('HX-PV-02') },
      { record: 'Solar PV switch-on record', code: 'HX-PV-03', ref, inPack: inPack('HX-PV-03') }
    );
  if (battery)
    records.push(
      { record: 'Battery inspection record', code: 'HX-BAT-01', ref, inPack: inPack('HX-BAT-01') },
      { record: 'Battery electrical tests (BS 7671)', code: 'HX-BAT-01 and HX-HO-04', ref: `${ref} and ${certNo}`, inPack: inPack('HX-BAT-01') && inPack('HX-HO-04') },
      { record: 'Battery function tests (charging, controls, alarms, cooling)', code: 'HX-BAT-02', ref, inPack: inPack('HX-BAT-02') },
      { record: 'Battery grid and back-up tests (loss of supply, export limit, switching to back-up)', code: 'HX-BAT-02', ref, inPack: inPack('HX-BAT-02') }
    );
  return {
    ok: true,
    input: {
      ...head(f),
      kind: kindRaw,
      testDate: f.job.commissionedOn ?? e.signedOn ?? f.today,
      standards: summaryStandards(f.job.products),
      battery: battery ? { desc: eDesc, cls: d.eess_class!, island, maxKw: maxKw!, usableKwh: s.battery_kwh! } : null,
      pv: solar
        ? {
            desc: pvDesc,
            kwp: s.kwp!,
            location: val(f, 'HX-HO-02', 'p_loc') ?? d.roof_faces!,
            est: d.est_kwh_year!,
            circuits,
          }
        : null,
      records,
      next,
      comments: val(f, 'HX-HO-02', 'comments'),
      electrician: { name: e.name, company: e.company, at: e.signedAt, path: e.signaturePath, statement: signedStatement(e.declaration, 'HX-HO-02') ?? SUMMARY_DECLARATIONS.install(summaryStandards(f.job.products)) },
      design,
    },
  };
}

/** Heliaxis's insurance-backed guarantee provider, unless a job's Paperwork names another. */
export const IBG_PROVIDER = 'QualityMark';

/** HX-HO-09's own page: how to switch this house's system off, one section for each technology on the job. */
type SwitchKey = 'ev' | 'evcu' | 'cu' | 'ac' | 'dc' | 'battery' | 'hp' | 'hpcu';
export const SWITCH_FIELDS: { key: SwitchKey; label: string; hint: string; for?: Tech | Tech[] }[] = [
  { key: 'ev', label: 'EV charger isolator', hint: 'e.g. On the wall beside the charger', for: 'ev' },
  { key: 'evcu', label: 'EV charger circuit at the consumer unit', hint: 'e.g. Under the stairs, labelled EV charger', for: 'ev' },
  { key: 'cu', label: 'Consumer unit circuit (solar or battery)', hint: 'Where it is and its label, e.g. Under the stairs, labelled Solar PV', for: ['solar', 'battery'] },
  { key: 'ac', label: 'AC isolator', hint: 'e.g. On the wall next to the inverter, in the loft', for: ['solar', 'battery'] },
  { key: 'dc', label: 'DC isolator', hint: 'e.g. Built into the inverter', for: 'solar' },
  { key: 'battery', label: 'Battery isolator', hint: 'e.g. On the side of the battery', for: 'battery' },
  { key: 'hp', label: 'Heat pump isolator', hint: 'e.g. On the wall beside the outdoor unit', for: 'heatpump' },
  { key: 'hpcu', label: 'Heat pump circuit at the consumer unit', hint: 'e.g. Under the stairs, labelled Heat pump', for: 'heatpump' },
];
/** The switches to ask about for a job's products. */
export const switchFieldsFor = (products: readonly string[]) => SWITCH_FIELDS.filter((x) => !x.for || ([] as string[]).concat(x.for).some((t) => products.includes(t)));
/** Where each switch usually is, used until the office or the electrician says exactly where. */
export const SWITCH_DEFAULTS: Record<SwitchKey, string> = {
  ev: 'the isolator next to your charger',
  evcu: 'the circuit breaker labelled for your EV charger',
  cu: 'the circuit breaker labelled for your solar or battery system',
  ac: 'the switch labelled AC isolator, next to your inverter',
  dc: 'the switch labelled DC isolator, on or next to your inverter',
  battery: 'the isolator on or next to your battery',
  hp: 'the isolator next to your heat pump’s outdoor unit',
  hpcu: 'the circuit breaker labelled for your heat pump',
};
/** The consumer unit's circuit on a job with only a charger to switch off (kept: older jobs may have it typed in as the "cu" switch). */
export const SWITCH_CU_EV = 'the circuit breaker labelled for your EV charger';
export type SwitchSection = { title: string; steps: string[] };
export type SwitchInput = JobHead & { sections: SwitchSection[]; backup: boolean; procedures: string[] };

/** One technology's section: its approved wording with the lines this job doesn't need left out, numbered 1…n, and the way back on worked out. */
export function switchSection(title: string, text: string, drop: (line: string) => boolean, where: Record<string, string>): SwitchSection {
  const kept = text.split('\n').filter((l) => !drop(l));
  let n = 0;
  const numbered = kept.map((l) => (/^\d+\./.test(l) ? l.replace(/^\d+\./, `${++n}.`) : l));
  const back = n > 1 ? `${Array.from({ length: n - 1 }, (_, i) => n - i).join(', ')}, then 1` : '1';
  const steps = numbered
    // One step: back on at the same switch, not "the other way: 1".
    .map((l) => (/^\d+\./.test(l) ? l : n === 1 && /^To switch it back on/.test(l) ? l.replace(/go the other way: [^.]*\./, 'switch the same circuit back on.') : l.replace(/\d+(?:, \d+)*,? then \d+/, back)))
    .map((l) => l.replace(/\{(\w+)\}/g, (_, k: string) => where[k] ?? ''));
  return { title, steps };
}

export function switchInput(f: HandoverFacts): Made<SwitchInput> {
  const techs = {
    solar: has(f, 'solar'),
    battery: has(f, 'battery'),
    heatpump: has(f, 'heatpump'),
    ev: has(f, 'ev'),
  };
  // Each technology on the job has its own wording, and each has to be approved before the page can be made.
  const needs: [boolean, DraftKey, string][] = [
    [techs.solar, 'shutdownSolar', 'solar'],
    [techs.battery, 'shutdownBattery', 'battery'],
    [techs.heatpump, 'shutdownHeatPump', 'heat pump'],
    [techs.ev, 'shutdown', 'EV charger'],
  ];
  for (const [on, key, label] of needs) if (on && !approved(f.settings, key)) return missing(`Approve the ${label} switching-off wording in CRM settings.`, 'settings');
  if (!needs.some(([on]) => on)) return missing('Add what was installed (solar, battery, heat pump or EV charger) to the job first.', 'settings');

  const v = f.electrician?.values ?? {};
  const dcSite = Array.isArray(v.pvt_iso_where) ? str((v.pvt_iso_where as unknown[])[0]) : str(v.pvt_iso_where);
  const typed = (k: string) => val(f, 'HX-HO-09', k);
  const where: Record<string, string> = {};
  const given: Record<string, string | null> = { ev: typed('ev'), evcu: typed('evcu') ?? (!techs.solar && !techs.battery && !techs.heatpump ? typed('cu') : null), cu: typed('cu'), ac: typed('ac'), dc: typed('dc') ?? dcSite, battery: typed('battery'), hp: typed('hp'), hpcu: typed('hpcu') };
  // Not told where a switch is: the standard place, so the page is always made (the office can say exactly where on the Handover tab).
  for (const x of SWITCH_FIELDS) where[x.key] = given[x.key] || SWITCH_DEFAULTS[x.key];
  const backup = techs.battery && (f.design.battery_backup === true || f.electrician?.values.eess_backup === 'yes');
  const evIsolator = techs.ev && (v.ev_isolator === 'yes' || !!typed('ev'));

  const sections: SwitchSection[] = [];
  if (techs.solar) sections.push(switchSection('Solar panels', DRAFTS.shutdownSolar.text, () => false, where));
  if (techs.battery)
    sections.push(
      switchSection(
        'Battery',
        DRAFTS.shutdownBattery.text,
        (l) =>
          // With solar the consumer unit circuit and AC isolator are the solar steps' switches: say so, and back on through them.
          techs.solar
            ? /^\d+\. Switch off (the circuit for your battery|the AC isolator)/.test(l) || /^To switch it back on, go the other way/.test(l)
            : /^If you also have solar panels/.test(l),
        where
      )
    );
  if (techs.heatpump) sections.push(switchSection('Heat pump', DRAFTS.shutdownHeatPump.text, () => false, where));
  if (techs.ev) sections.push(switchSection('EV charger', DRAFTS.shutdown.text, (l) => !evIsolator && /^\d+\. Switch off the charger’s own isolator/.test(l), where));
  // The back-up warning only when the battery gives back-up power (a design detail left ticked on a job with no battery isn't one).
  for (const sec of sections) if (!backup) sec.steps = sec.steps.filter((l) => !/back-up power/.test(l));
  return {
    ok: true,
    input: {
      ...head(f),
      sections,
      backup,
      procedures: f.library.filter((l) => l.slot === 'HX-HO-09' || l.kind === 'procedure').map((l) => l.name),
    },
  };
}

/** HX-HO-18's payment receipt: only the payments recorded, never a balance (D21). */
export type ReceiptInput = JobHead & { lines: { date: string; what: string; method: string; reference: string | null; pence: number }[] };
const METHOD: Record<Payment['method'], string> = { card: 'Card', bank_transfer: 'Bank transfer', other: 'Other' };
const KIND: Record<Payment['kind'], string> = { stage: 'Stage payment', final: 'Final payment', other: 'Payment' };
export function receiptInput(f: HandoverFacts): Made<ReceiptInput> {
  const lines: ReceiptInput['lines'] = [];
  const dep = f.job.deposit;
  if (dep.paidAt && dep.amount && dep.amount > 0) lines.push({ date: dep.paidAt.slice(0, 10), what: 'Deposit', method: 'Card', reference: dep.ref, pence: Math.round(dep.amount * 100) });
  for (const p of [...f.payments].sort((a, b) => (a.paid_on < b.paid_on ? -1 : 1))) lines.push({ date: p.paid_on, what: KIND[p.kind], method: METHOD[p.method], reference: p.reference, pence: p.amount_pence });
  if (!lines.length) return waiting('No payments recorded yet.', 'invoice');
  return { ok: true, input: { ...head(f), lines } };
}

/* ── For copying into other systems (D11): the MCS database and building control ─ */

export type CopyField = { label: string; value: string | null };

/** "Copy for MID": what the MCS Installation Database asks for, in its order, each with a copy button. */
export function midFields(f: HandoverFacts): CopyField[] {
  const eq = equipmentOf(f);
  const out: CopyField[] = [
    { label: 'Installation address', value: siteAddress(f) || null },
    { label: 'Customer', value: f.customer.name || null },
    { label: 'Commissioning date', value: f.job.commissionedOn ? longDay(f.job.commissionedOn) : null },
    { label: 'MPAN', value: f.system.mpan },
  ];
  if (has(f, 'solar')) {
    out.push({ label: 'System size (kWp)', value: f.system.kwp != null ? String(f.system.kwp) : null });
    out.push({ label: 'Estimated generation (kWh a year)', value: f.design.est_kwh_year != null ? String(f.design.est_kwh_year) : null });
  }
  for (const e of eq) {
    out.push({ label: `${e.what}${e.count ? ` (${e.count})` : ''}`, value: e.model });
    if (e.serials.length) out.push({ label: `${e.what}: serial number${e.serials.length > 1 ? 's' : ''}`, value: e.serials.join(', ') });
  }
  return out;
}

/** Notify building control (REGS 1.7): the values the scheme's form asks for. */
export function buildingControlFields(f: HandoverFacts): CopyField[] {
  const what = [has(f, 'solar') && 'solar PV', has(f, 'battery') && 'battery storage', has(f, 'ev') && 'an EV charge point', has(f, 'heatpump') && 'a heat pump supply'].filter(Boolean) as string[];
  return [
    { label: 'Installation address', value: siteAddress(f) || null },
    { label: 'Type of work', value: what.length ? `New circuit for ${list(what)}` : null },
    { label: 'Completion date', value: f.job.commissionedOn ? longDay(f.job.commissionedOn) : null },
    { label: 'Certificate reference', value: certRef(f) },
  ];
}
