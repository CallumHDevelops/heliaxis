import { NextResponse } from 'next/server';
import { processOutbox, remindUnanswered } from '@/lib/whatsapp/inbox';
import { remindNextSteps } from '@/lib/crm/server';
import { runCrmAutomations } from '@/lib/crm/automation';
import { remindDueTasks } from '@/lib/tasks-server';
import { remindTimedTasks, syncTimedTasks } from '@/lib/tasks-timed';
import { runBookingJobs } from '@/lib/booking/jobs';
import { pollMailbox } from '@/lib/ms365';
import { suggestCall } from '@/lib/crm/call-suggest';
import { fillFromMessage } from '@/lib/crm/read-details';
import { newPart, plainText } from '@/lib/email/call-request';
import { notifyEnquiryTeam } from '@/lib/whatsapp/inbox';
import { finishMergeFiles } from '@/lib/crm/merge';
import { flushDocumentNotices } from '@/lib/crm/portal-notify';
import { dailyAutoApply } from '@/lib/seo/server';
import { runFollowUps } from '@/lib/crm/follow-up';
import { sendMorningBriefings } from '@/lib/assistant/morning';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

function authorized(req: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret) return process.env.NODE_ENV !== 'production';
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

/**
 * Every minute (Supabase pg_cron → see supabase/whatsapp.sql): CRM automations (reminders, reviews,
 * lead alerts, sequences), new emails from Microsoft 365, and WhatsApp smart replies, intros and
 * chasers that are due, remind the team about customers left waiting, push CRM next steps that
 * have fallen due, the morning task round-up, and survey booking's background jobs (lapsed holds,
 * reminders, the Outlook copy). Booking runs last, so a long Outlook copy never holds up the customer
 * messages; it starts no new work after 40 s, inside the 60 s limit. A failure in either of those two
 * never stops the rest.
 */
export async function GET(req: Request) {
  if (!authorized(req)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const started = Date.now();
  const result = await processOutbox();
  const reminded = await remindUnanswered().catch(() => 0);
  const followUps = await remindNextSteps().catch(() => 0);
  const tasksDue = await remindDueTasks().catch(() => 0);
  // Tasks with a time: the 30 and 15 minute reminders, and their copy in Outlook.
  const tasksSoon = await remindTimedTasks().catch(() => 0);
  const tasksCalendar = await syncTimedTasks().catch(() => 0);
  // 07:30 on weekdays: Metis's morning briefing push (src/lib/assistant/morning.ts).
  const briefings = await sendMorningBriefings().catch(() => 0);
  // Weekday mornings: a call task and a diary slot for each lead whose WhatsApp has had no reply (src/lib/crm/follow-up.ts).
  const followUpCalls = await runFollowUps().catch(() => 0);
  // Daily: SEO title and description changes whose hold has ended go live (src/lib/seo/policy.ts).
  const seoAuto = await dailyAutoApply().catch(() => 0);
  const crm = await runCrmAutomations().catch((e) => ({ error: e instanceof Error ? e.message : 'failed' }));
  const emails = await pollMailbox(async (enquiryId, name, subject, extra) => {
    await notifyEnquiryTeam(`Email from ${name}`, subject, `/admin/crm?enquiry=${enquiryId}`, { tag: `em-${enquiryId}` });
    // Their name, postcode or address in the email (above the quoted thread): onto the customer and the job, where blank.
    if (extra) await fillFromMessage(enquiryId, newPart(plainText(extra.body)), 'email').catch(() => null);
    // "I'm available at 12 if you are": check the diary and ask whether to add the call (src/lib/crm/call-suggest.ts).
    if (extra) await suggestCall({ enquiryId, name, body: extra.body, source: `email:${extra.messageId}`, via: 'email', receivedAt: extra.at, subject }, (t, b, h) => notifyEnquiryTeam(t, b, h)).catch(() => null);
  }).catch((e) => `error: ${e instanceof Error ? e.message : 'failed'}`);
  // Files from a merge whose move was cut off (src/lib/crm/merge.ts). Never throws.
  const mergeFiles = await finishMergeFiles();
  // New documents in customers' portals: one summary message per job, 30 quiet minutes after the last (src/lib/crm/portal-notify.ts).
  const portalDocs = await flushDocumentNotices(createAdminClient()).catch((e) => `error: ${e instanceof Error ? e.message : 'failed'}`);
  // Last, so a long Outlook copy never holds up the customer messages or the mailbox.
  const booking = await runBookingJobs({ until: started + 40_000 }).catch((e) => ({ error: String(e) }));
  return NextResponse.json({ ok: true, ...result, reminded, followUps, tasksDue, tasksSoon, tasksCalendar, briefings, followUpCalls, seoAuto, booking, crm, emails, mergeFiles, portalDocs });
}
