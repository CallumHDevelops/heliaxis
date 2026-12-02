import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';
import { notify } from '@/lib/notify';
import { portalsFor } from '@/lib/portals';
import { emailShell, esc, sendEmail, siteBaseUrl } from '@/lib/subcontractors/server';
import { logSync } from '@/lib/qbo/store';
import { NotConnectedError } from '@/lib/qbo/token-manager';
import { DEFAULT_FILTERS } from './filters';
import { gbp2, longDay } from './format';
import { loadFinanceModel } from './read-model';
import { refreshAll } from './refresh';
import { DEFAULT_SETTINGS } from './settings';
import { buildWeeklyReport, isReportHour, reportDay, type MismatchInvoice, type WeeklyReport } from './weekly-report';

/**
 * Builds, stores and delivers the weekly payments report.
 *  - runWeeklyReport: refresh from QuickBooks, build from the read model, save this week's row (used by "Run now" and the cron).
 *  - runScheduledWeeklyReport: the Monday 07:00 London run. Claims the week first, so it delivers once per week however
 *    many cron entries or retries reach it; then notifies finance users and (if the admin switch is on) emails them.
 * The only automatic email is this one, to our own finance staff. Nothing goes to customers or suppliers.
 */

const db = () => createAdminClient();

export type StoredReport = { week_start: string; built_at: string | null; payload: WeeklyReport | null; summary: string | null; emailed_at: string | null; notified_at: string | null; email_count: number };

/** HAP invoices flagged as differing from QuickBooks (empty before invoices.sql has run). */
async function loadMismatches(): Promise<MismatchInvoice[]> {
  const { data, error } = await db().from('crm_invoices').select('id, qbo_doc_number, title, gross_pence, qbo_total_pence, status, crm_projects(project_ref)').eq('totals_mismatch', true).neq('status', 'void').limit(200);
  if (error) return [];
  return ((data ?? []) as { id: string; qbo_doc_number: string | null; title: string | null; gross_pence: number; qbo_total_pence: number | null; crm_projects: { project_ref: string | null } | { project_ref: string | null }[] | null }[]).map((r) => {
    const p = Array.isArray(r.crm_projects) ? r.crm_projects[0] : r.crm_projects;
    return { id: r.id, doc_number: r.qbo_doc_number, title: r.title, gross_pence: Number(r.gross_pence) || 0, qbo_total_pence: r.qbo_total_pence === null ? null : Number(r.qbo_total_pence), project_ref: p?.project_ref ?? null };
  });
}

/** Refresh from QuickBooks (a failure is recorded, not fatal: the report is then marked out of date), build, and save this week's row. */
export async function runWeeklyReport(opts: { actor: string | null; now?: number }): Promise<{ report: WeeklyReport }> {
  const now = opts.now ?? Date.now();
  let refreshError: string | null = null;
  try {
    await refreshAll(opts.actor);
  } catch (e) {
    refreshError = e instanceof NotConnectedError ? 'QuickBooks is not connected.' : 'The refresh did not finish.';
  }
  const [m, mismatches] = await Promise.all([loadFinanceModel(DEFAULT_FILTERS), loadMismatches()]);
  const { day } = reportDay(now);
  const report = buildWeeklyReport(
    {
      openBills: m.openBills,
      openInvoices: m.openInvoices,
      bank: m.bank,
      freshness: { syncedAt: m.freshness.syncedAt, stale: m.freshness.stale, connected: m.freshness.connected },
      refreshError,
      mismatches,
      awaitingApproval: null, // the finance inbox is a later milestone
      lastChasers: {}, // HAP does not record payment chasers against QuickBooks invoices yet
      forReviewCount: null, // not readable through the QuickBooks API
    },
    day,
  );
  const { error } = await db()
    .from('weekly_reports')
    .upsert({ week_start: report.week_start, built_at: new Date(now).toISOString(), built_by: opts.actor, payload: report, summary: report.summary, last_error: refreshError }, { onConflict: 'week_start' });
  if (error) throw new Error('Could not save the weekly report. Has supabase/weekly-report.sql been run?');
  return { report };
}

/** The newest stored report (null before the first run or before weekly-report.sql has run). */
export async function loadLatestWeeklyReport(): Promise<StoredReport | null> {
  const { data, error } = await db().from('weekly_reports').select('week_start, built_at, payload, summary, emailed_at, notified_at, email_count').not('payload', 'is', null).order('week_start', { ascending: false }).limit(1).maybeSingle();
  if (error || !data) return null;
  return data as StoredReport;
}

/** For Metis: the latest one-line summary ("£X to pay this week across N bills; £Y overdue from customers"), with when it was built. */
export async function getLatestWeeklySummary(): Promise<{ week_start: string; built_at: string | null; summary: string; stale: boolean } | null> {
  const r = await loadLatestWeeklyReport();
  if (!r?.summary) return null;
  return { week_start: r.week_start, built_at: r.built_at, summary: r.summary, stale: r.payload?.stale ?? true };
}

type Person = { id: string; email: string | null; full_name: string | null; role: string | null; status: string | null; portals: string[] | null };

/** Approved staff who can see Finance (admins and users with the finance portal). */
export async function financeRecipients(): Promise<Person[]> {
  const { data } = await db().from('profiles').select('id, email, full_name, role, status, portals').eq('status', 'approved');
  return ((data ?? []) as Person[]).filter((p) => portalsFor(p).includes('finance'));
}

/** The email body: the summary, the lists and the cash view (the button to the page is added by emailShell). */
export function weeklyEmailHtml(r: WeeklyReport): string {
  const row = (cells: string[]) => `<tr>${cells.map((c, i) => `<td style="padding:4px 6px;border-bottom:1px solid #e4ddcc;${i >= cells.length - 1 ? 'text-align:right' : ''}">${c}</td>`).join('')}</tr>`;
  const table = (rows: string[]) => (rows.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="font-size:13px;border-collapse:collapse">${rows.join('')}</table>` : '<p style="color:#6b6656">Nothing.</p>');
  const pay = [...r.to_pay.groups.flatMap((g) => g.lines)].map((l) => row([esc(longDay(l.due_date)), esc(l.supplier), esc(l.invoice_number ?? ''), esc(gbp2(l.net_pence))]));
  const over = r.overdue_to_pay.lines.map((l) => row([`${l.days_overdue} days`, esc(l.supplier), esc(l.invoice_number ?? ''), esc(gbp2(l.net_pence))]));
  const inc = r.due_in.overdue.map((l) => row([`${l.days_overdue} days`, esc(l.customer), esc(l.invoice_number ?? ''), esc(gbp2(l.balance_pence))]));
  return [
    `<p><b>${esc(r.summary)}</b></p>`,
    r.stale ? '<p style="color:#a06a00"><b>Some figures may be out of date.</b> Check the page before paying anything.</p>' : '',
    `<h3 style="font-size:15px;margin:18px 0 6px">To pay this week: ${esc(gbp2(r.to_pay.net_pence))}</h3>`,
    table(pay),
    `<h3 style="font-size:15px;margin:18px 0 6px">Overdue to pay: ${esc(gbp2(r.overdue_to_pay.net_pence))}</h3>`,
    table(over),
    `<h3 style="font-size:15px;margin:18px 0 6px">Overdue from customers: ${esc(gbp2(r.due_in.overdue_pence))}</h3>`,
    table(inc),
    r.cash.available
      ? `<p style="margin-top:18px">${esc(r.cash.label)}: <b>${esc(gbp2(r.cash.bank_pence))}</b>. Expected end-of-week position (estimate): <b>${esc(gbp2(r.cash.expected_end_pence))}</b>.</p>`
      : '',
    r.flags.length ? `<p><b>${r.flags.length} flag${r.flags.length === 1 ? '' : 's'}</b> to check on the page.</p>` : '',
    `<p style="color:#6b6656;font-size:13px">HAP never pays anything: this is a list to pay from the bank.</p>`,
  ].join('');
}

/**
 * Whether the admin email switch is on. Fails closed: the switch is read on its own (not through loadSettings, which falls
 * back to the defaults on any error), and if that read fails the email is not sent. No row at all means the default.
 */
export async function weeklyEmailSwitch(): Promise<{ on: boolean; error: string | null }> {
  const { data, error } = await db().from('fin_settings').select('value').eq('key', 'weekly_report_email').maybeSingle();
  if (error) return { on: false, error: 'The email switch could not be read, so the weekly email was not sent.' };
  if (!data) return { on: DEFAULT_SETTINGS.weekly_report_email, error: null };
  return { on: (data as { value: unknown }).value === true, error: null };
}

/** Notify (and, when the switch is on, email) every finance user. Returns how many emails went. */
async function deliver(r: WeeklyReport): Promise<{ notified: number; emailed: number; emailError: string | null }> {
  const people = await financeRecipients();
  const href = '/admin/finance/weekly';
  for (const p of people) await notify({ userId: p.id, kind: 'weekly_report', title: 'Weekly payments report', body: r.summary, href, tag: `weekly-report-${r.week_start}` }).catch(() => null);
  const sw = await weeklyEmailSwitch();
  let emailed = 0;
  if (sw.on) {
    const url = `${siteBaseUrl()}${href}`;
    const subject = `Weekly payments report, week of ${longDay(r.week_start)}`;
    const html = emailShell(subject, weeklyEmailHtml(r), { href: url, label: 'Open the report' }, 'Finance', 'Sent to Heliaxis finance staff only. An admin can turn this email off on the report page.');
    for (const p of people) {
      if (!p.email) continue;
      const sent = await sendEmail({ to: p.email, subject, html, text: `${r.summary}\n\nOpen the report: ${url}`, from: 'Heliaxis Finance <noreply@heliaxis.co.uk>', idempotencyKey: `weekly-report-${r.week_start}-${p.id}` }).catch(() => ({ ok: false as const, error: 'failed' }));
      if (sent.ok) emailed += 1;
    }
  }
  return { notified: people.length, emailed, emailError: sw.error };
}

export type ScheduledOutcome = { ran: false; reason: 'not_report_hour' | 'already_ran' | 'not_set_up' } | { ran: true; week_start: string; notified: number; emailed: number };

/** The Monday 07:00 London run. Acts only in that hour, and only once per week. */
export async function runScheduledWeeklyReport(now = Date.now()): Promise<ScheduledOutcome> {
  if (!isReportHour(now)) return { ran: false, reason: 'not_report_hour' };
  const { week_start } = reportDay(now);
  const t = db().from('weekly_reports');
  const ins = await t.upsert({ week_start }, { onConflict: 'week_start', ignoreDuplicates: true });
  if (ins.error) return { ran: false, reason: 'not_set_up' };
  const claim = await db().from('weekly_reports').update({ scheduled_at: new Date(now).toISOString() }).eq('week_start', week_start).is('scheduled_at', null).select('week_start');
  if (claim.error || !(claim.data ?? []).length) return { ran: false, reason: 'already_ran' };
  try {
    const { report } = await runWeeklyReport({ actor: null, now });
    const { notified, emailed, emailError } = await deliver(report);
    const stamp = new Date().toISOString();
    await db().from('weekly_reports').update({ notified_at: stamp, ...(emailed ? { emailed_at: stamp, email_count: emailed } : {}), ...(emailError ? { last_error: emailError } : {}) }).eq('week_start', week_start);
    return { ran: true, week_start, notified, emailed };
  } catch (e) {
    // Give the week back, so a retry inside the hour can run it.
    await db().from('weekly_reports').update({ scheduled_at: null, last_error: e instanceof Error ? e.message.slice(0, 300) : 'failed' }).eq('week_start', week_start);
    await logSync({ direction: 'pull', entity: 'weekly-report', callClass: 'Auth', status: 'error', error: 'The weekly report did not build.' }).catch(() => null);
    throw e;
  }
}
