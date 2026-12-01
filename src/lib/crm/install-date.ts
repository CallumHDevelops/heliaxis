import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { logActivity } from '@/lib/crm/server';
import { applyStageEvent } from '@/lib/crm/move-stage';
import { ensureBookingToken } from '@/lib/crm/booking-link';
import { locationUrl } from '@/lib/booking/location-server';
import { londonSlot } from '@/lib/booking/engine';
import { syncProjectCalendar } from '@/lib/booking/calendar-sync';
import { sendSystem } from '@/lib/whatsapp/inbox';
import { whatsappConfigured } from '@/lib/whatsapp/api';
import { sendSms, smsConfigured, toMsisdn } from '@/lib/sms';
import { emailShell, esc } from '@/lib/email-brand';
import { msConfigured, sendMail } from '@/lib/ms365';
import { greetingName } from '@/lib/greeting-name';

/**
 * A customer has asked for (or provisionally booked) an installation date: the office confirms it, or proposes another, and the customer is told.
 * Confirming also makes sure we know exactly where the property is: if the customer has not confirmed a pin for this address, the
 * message asks them to (the /where page: a map with a pin they can move). A pin confirmed on another of their jobs at the same
 * postcode is reused, not asked for again.
 */
type Db = ReturnType<typeof createAdminClient>;
type Pref = { dates?: string[]; provisional?: boolean; flexible?: boolean; notes?: string; at?: string; confirmed?: { date: string; at: string; by: string }; proposed?: { date: string; at: string; by: string } };

const DAY_WORDS = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const YMD = /^\d{4}-\d{2}-\d{2}$/;
const norm = (pc: string | null | undefined) => String(pc ?? '').replace(/\s+/g, '').toUpperCase();

export const installWords = {
  confirm: (x: { first: string; date: string; pin: string | null; me: string }) =>
    `Hi ${x.first}, thanks for choosing a date. I'm pleased to confirm your installation for ${x.date}.${x.pin ? ` So our installers find you first time, please confirm exactly where the property is: tap ${x.pin}, check the pin and move it if it isn't quite right.` : ''} Any questions, just reply here. ${x.me}, Heliaxis`,
  propose: (x: { first: string; theirs: string | null; date: string; me: string }) =>
    `Hi ${x.first}, thanks for your preferred date${x.theirs ? ` of ${x.theirs}` : ''}. Unfortunately we can't do that day. Could we do ${x.date} instead? Just reply to let me know if that works, or suggest another day that suits you. ${x.me}, Heliaxis`,
  pin: (x: { first: string; pin: string; me: string }) =>
    `Hi ${x.first}, so our installers find you first time, please confirm the location of your property on the map: ${x.pin}. It takes a few seconds: check the pin and move it if it isn't quite right. ${x.me}, Heliaxis`,
};

type Job = { id: string; enquiry_id: string; stage: string; postcode: string | null; install_at: string | null; install_days: number | null; install_pref: Pref | null; location_confirmed_at: string | null };

async function jobOf(db: Db, id: string): Promise<Job | null> {
  const { data } = await db.from('crm_projects').select('id, enquiry_id, stage, postcode, install_at, install_days, install_pref, location_confirmed_at').eq('id', id).maybeSingle();
  return (data as Job | null) ?? null;
}

/** The link to ask for a pin with, or null when the pin is already known (confirmed here, or on another job at the same postcode, which is copied across). */
export async function pinLinkIfNeeded(projectId: string, db: Db = createAdminClient()): Promise<string | null> {
  const job = await jobOf(db, projectId);
  if (!job) return null;
  if (job.location_confirmed_at) return null;
  if (job.postcode) {
    const { data: others } = await db.from('crm_projects').select('postcode, site_lat, site_lng, location_confirmed_at, location_moved_m').eq('enquiry_id', job.enquiry_id).neq('id', projectId).not('location_confirmed_at', 'is', null);
    const same = (others ?? []).find((o) => norm(o.postcode as string) === norm(job.postcode) && typeof o.site_lat === 'number' && typeof o.site_lng === 'number');
    if (same) {
      await db.from('crm_projects').update({ site_lat: same.site_lat, site_lng: same.site_lng, location_confirmed_at: same.location_confirmed_at, location_moved_m: same.location_moved_m ?? null }).eq('id', projectId);
      return null;
    }
  }
  const token = await ensureBookingToken(projectId, { anyStage: true });
  return token ? locationUrl(token) : null;
}

/** Who is acting: a person, or the system (no id) when it happens by itself. */
type By = { id: string | null; name: string };

/** Tell the customer: email, then WhatsApp (free text inside their 24 hours), and a text if WhatsApp could not take it. One line per channel. */
async function tell(x: { enquiryId: string; projectId: string; subject: string; title: string; text: string; cta?: { href: string; label: string }; by: By }): Promise<string[]> {
  const out: string[] = [];
  const db = createAdminClient();
  const { data: e } = await db.from('enquiries').select('email, phone').eq('id', x.enquiryId).maybeSingle();
  const email = String(e?.email ?? '').trim();
  const phone = (e?.phone as string | null) ?? null;
  if (email && msConfigured()) {
    try {
      const body = `<p style="margin:0 0 12px">${esc(x.text).replace(/\n/g, '<br>')}</p>`;
      await sendMail({ to: email, subject: x.subject, text: x.cta ? `${x.text}\n\n${x.cta.href}` : x.text, html: emailShell(x.title, body, x.cta, 'Heliaxis', 'heliaxis.co.uk · You are receiving this email from Heliaxis.') });
      out.push(`Email sent to ${email}`);
    } catch (err) {
      out.push(`Email NOT sent: ${err instanceof Error ? err.message : 'failed'}`);
    }
  } else out.push(email ? 'Email NOT sent: Microsoft 365 isn’t connected.' : 'No email address on file.');
  let wa = false;
  if (whatsappConfigured()) {
    const r = await sendSystem(x.enquiryId, { text: x.text }, 'install-date');
    wa = r.ok;
    out.push(r.ok ? 'WhatsApp sent' : `WhatsApp NOT sent: ${r.error}`);
  }
  // A text only when the other ways did not reach them.
  if (!wa && !email && smsConfigured() && toMsisdn(phone)) {
    const r = await sendSms(phone as string, x.text);
    out.push(r.ok ? `Text sent to ${phone}` : `Text NOT sent: ${r.error}`);
  }
  await logActivity({ enquiryId: x.enquiryId, projectId: x.projectId, kind: 'system', body: `${x.subject}: ${out.join('. ')}`, byId: x.by.id }).catch(() => null);
  return out;
}

const check = (date: string): string | null => {
  if (!YMD.test(date)) return 'Pick a date.';
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  if (d === 0 || d === 6) return 'We install Monday to Friday.';
  if (date < new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' })) return 'That date has already gone.';
  return null;
};

async function firstAndName(db: Db, enquiryId: string) {
  const { data: e } = await db.from('enquiries').select('name').eq('id', enquiryId).maybeSingle();
  return greetingName(e?.name as string | null) || 'there';
}

/** Confirm the installation for this date: the job's install date is set (diary, Outlook and the stage follow) and the customer is told, with the pin request when needed. */
export async function confirmInstallDate(x: { projectId: string; date: string; days?: number; by: By }): Promise<{ ok: true; lines: string[]; pinAsked: boolean } | { ok: false; error: string }> {
  const bad = check(x.date);
  if (bad) return { ok: false, error: bad };
  const db = createAdminClient();
  const job = await jobOf(db, x.projectId);
  if (!job) return { ok: false, error: 'Job not found.' };
  const now = new Date().toISOString();
  const days = Math.max(1, Math.min(30, Math.round(x.days ?? job.install_days ?? 1) || 1));
  const pref: Pref = { ...(job.install_pref ?? {}), provisional: false, confirmed: { date: x.date, at: now, by: x.by.name } };
  delete pref.proposed;
  const { error } = await db.from('crm_projects').update({ install_at: new Date(londonSlot(x.date, '08:00')).toISOString(), install_days: days, install_pref: pref, updated_at: now }).eq('id', x.projectId);
  if (error) return { ok: false, error: error.message };
  await logActivity({ enquiryId: job.enquiry_id, projectId: x.projectId, kind: 'system', body: `Installation confirmed for ${DAY_WORDS(x.date)}`, byId: x.by.id }).catch(() => null);
  await applyStageEvent(x.projectId, 'install_booked', { byId: x.by.id, note: 'install date confirmed' }).catch(() => null);
  const pin = await pinLinkIfNeeded(x.projectId, db);
  const first = await firstAndName(db, job.enquiry_id);
  const me = x.by.name.split(/\s+/)[0] || 'Heliaxis';
  const lines = await tell({
    enquiryId: job.enquiry_id,
    projectId: x.projectId,
    subject: `Installation confirmed for ${DAY_WORDS(x.date)}`,
    title: `Your installation is confirmed for ${DAY_WORDS(x.date)}`,
    text: installWords.confirm({ first, date: DAY_WORDS(x.date), pin, me }),
    ...(pin ? { cta: { href: pin, label: 'Confirm your location' } } : {}),
    by: x.by,
  });
  if (pin) await db.from('cms_kv').upsert({ key: ASKED(x.projectId), value: now, updated_at: now });
  await syncProjectCalendar(x.projectId).catch(() => null);
  await askToConfirmTrades(x.projectId, DAY_WORDS(x.date));
  return { ok: true, lines, pinAsked: !!pin };
}

/** We can't do the date they asked for: suggest another. Their request stays on the job, with ours beside it, until one is confirmed. */
export async function proposeInstallDate(x: { projectId: string; date: string; by: By }): Promise<{ ok: true; lines: string[] } | { ok: false; error: string }> {
  const bad = check(x.date);
  if (bad) return { ok: false, error: bad };
  const db = createAdminClient();
  const job = await jobOf(db, x.projectId);
  if (!job) return { ok: false, error: 'Job not found.' };
  const now = new Date().toISOString();
  const pref: Pref = { ...(job.install_pref ?? {}), proposed: { date: x.date, at: now, by: x.by.name } };
  const { error } = await db.from('crm_projects').update({ install_pref: pref, updated_at: now }).eq('id', x.projectId);
  if (error) return { ok: false, error: error.message };
  const first = await firstAndName(db, job.enquiry_id);
  const theirs = job.install_pref?.dates?.[0] ? DAY_WORDS(job.install_pref.dates[0]) : null;
  const text = installWords.propose({ first, theirs, date: DAY_WORDS(x.date), me: x.by.name.split(/\s+/)[0] || 'Heliaxis' });
  const lines = await tell({ enquiryId: job.enquiry_id, projectId: x.projectId, subject: `Suggested installation date: ${DAY_WORDS(x.date)}`, title: 'Another installation date?', text, by: x.by });
  return { ok: true, lines };
}

/** Ask the customer to confirm where the property is (the pin map), if we do not already know. */
export async function askForPin(x: { projectId: string; by: By }): Promise<{ ok: true; lines: string[]; already: boolean } | { ok: false; error: string }> {
  const db = createAdminClient();
  const job = await jobOf(db, x.projectId);
  if (!job) return { ok: false, error: 'Job not found.' };
  const pin = await pinLinkIfNeeded(x.projectId, db);
  if (!pin) return { ok: true, lines: [], already: true };
  const first = await firstAndName(db, job.enquiry_id);
  const lines = await tell({ enquiryId: job.enquiry_id, projectId: x.projectId, subject: 'Please confirm the location of your property', title: 'Where should we come?', text: installWords.pin({ first, pin, me: x.by.name.split(/\s+/)[0] || 'Heliaxis' }), cta: { href: pin, label: 'Confirm your location' }, by: x.by });
  return { ok: true, lines, already: false };
}


const ASKED = (id: string) => `pin-asked:${id}`;

/**
 * Asks the customer to confirm where the property is, by itself, once: when their deposit is paid, or when they pick an installation
 * date, or when they sign with no deposit to pay. Never twice for a job, never when we already have their pin (confirmed here, or on
 * another of their jobs at the same postcode). Never throws.
 */
export async function autoAskPin(projectId: string, why: 'payment' | 'date' | 'signed'): Promise<'asked' | 'known' | 'already' | 'failed'> {
  try {
    const db = createAdminClient();
    const { data: seen } = await db.from('cms_kv').select('value').eq('key', ASKED(projectId)).maybeSingle();
    if (seen?.value) return 'already';
    const job = await jobOf(db, projectId);
    if (!job) return 'failed';
    const pin = await pinLinkIfNeeded(projectId, db);
    if (!pin) return 'known';
    await db.from('cms_kv').upsert({ key: ASKED(projectId), value: new Date().toISOString(), updated_at: new Date().toISOString() });
    const first = await firstAndName(db, job.enquiry_id);
    const lead = why === 'payment' ? 'Thank you for your payment. ' : why === 'date' ? 'Thanks for choosing a date. ' : 'Thank you for accepting your quote. ';
    const lines = await tell({
      enquiryId: job.enquiry_id,
      projectId,
      subject: 'Please confirm the location of your property',
      title: 'Where should we come?',
      text: `Hi ${first}, ${lead}So our installers find you first time, please confirm the location of your property on the map: ${pin}. It takes a few seconds: check the pin and move it if it isn't quite right. The Heliaxis team`,
      cta: { href: pin, label: 'Confirm your location' },
      by: { id: null, name: 'Heliaxis' },
    });
    return lines.some((l) => /sent/i.test(l) && !/NOT sent/i.test(l)) ? 'asked' : 'failed';
  } catch {
    return 'failed';
  }
}

/**
 * The install is confirmed: ask the person looking after the job to confirm the trades (scaffolder, electrician…) so their paperwork links
 * can go out. A task on the job and a notification, once per job.
 */
export async function askToConfirmTrades(projectId: string, dateWords: string): Promise<void> {
  try {
    const db = createAdminClient();
    const { data: p } = await db.from('crm_projects').select('id, enquiry_id, title, owner_id').eq('id', projectId).maybeSingle();
    if (!p) return;
    const { defaultOwnerId } = await import('@/lib/crm/default-owner');
    const owner = ((p.owner_id as string | null) ?? null) || (await defaultOwnerId(db));
    if (!owner) return;
    const key = `trades:${projectId}`;
    const { data: have } = await db.from('tasks').select('id').eq('source_key', key).limit(1);
    if (have?.length) return;
    const title = `Confirm the trades for ${String(p.title ?? 'this job')} (install ${dateWords})`;
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/London' });
    await db.from('tasks').insert({ title, notes: 'The install date is confirmed. Pick who is doing each part (scaffolder, electrician, roofer…) on the job’s Site tab so their paperwork links go out.', assignee_id: owner, due_date: today, priority: 'high', status: 'todo', crm_project_id: projectId, created_by: owner, source_key: key });
    const { notify } = await import('@/lib/notify');
    await notify({ userId: owner, kind: 'trades', title: `Confirm the trades: ${String(p.title ?? '')}`, body: `Install ${dateWords} is confirmed. Pick who is doing it so their paperwork links go out.`, href: `/admin/crm/${projectId}?tab=site` });
  } catch {
    // The date is already confirmed; this is a reminder only.
  }
}
