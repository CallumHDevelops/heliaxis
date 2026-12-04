import type { AutoMessage } from './types';

/**
 * Every message HAP sends by itself, or sends on a trigger when someone presses one button.
 * Entries are hand-written from the code, audited on 2026-12-02. Update the entry when an automation changes.
 *
 * Wording is quoted from the code. {first} style blanks are filled in per person. WhatsApp templates are listed
 * with the "ready-made" wording kept in src/lib/whatsapp/templates-shared.ts; the version Meta has actually approved
 * can differ, and was not checked.
 */

export const AUTOMATIONS: AutoMessage[] = [
  /* ───────────────────────────── New enquiries ───────────────────────────── */
  {
    id: 'website-enquiry-receipt',
    name: 'We have your enquiry (website form receipt)',
    group: 'New enquiries',
    audience: 'Lead',
    trigger: 'Someone sends the quote or contact form on the website (including the survey request at the end of the solar estimator).',
    channels: ['Email'],
    wording: `Subject: We’ve received your enquiry | Heliaxis  (a form from the solar estimator says "survey request" instead of "enquiry")

Hi {first},
Thanks for getting in touch. We have your enquiry and a real person is on it.
[Where / Interested in / Your estimate, when given]
What happens next:
1. We call you: A member of the team will ring within one working day to talk it through and find a time that suits you.
2. A free survey: We look at your roof, shading and electrics, so the price is based on your home, not a guess.
3. A fixed price: You get a clear quote in writing. No obligation and no pushy sales.
Quicker? Do it yourself: [Book a free survey] [Message us on WhatsApp]
Anything to add, or a better time to call? Just reply to this email, or ring us on 01633 965205 (Mon–Fri 8am–6pm, weekends 10am–3pm).
Kind regards, The Heliaxis team`,
    timing: 'Straight away after the form is saved. Not held for quiet hours. Skipped if the same address already got one in the last hour.',
    offSwitch: 'No switch: needs a code change (sendEnquiryReceipt is called from the form route). It also does nothing if Microsoft 365 is not connected.',
    respectsOptOut: 'n/a',
    files: ['src/lib/enquiry-receipt.ts', 'src/app/api/quote/route.ts'],
    loggedAs: 'crm_emails (direction out, subject starts "We’ve received your", automatic = no sent_by).',
    risks: [
      { level: 'medium', note: 'It promises a phone call "within one working day" and gives opening hours; if the team cannot keep that, every enquiry has been promised it.' },
      { level: 'medium', note: 'The same person can also get the solar estimator quote email, a WhatsApp from the team and this receipt within minutes, because nothing links them.' },
      { level: 'low', note: 'The one-an-hour limit only checks the email address, so someone who types a different address each time gets a receipt every time.' },
    ],
  },
  {
    id: 'meta-lead-first-whatsapp',
    name: 'First WhatsApp to a new Meta lead',
    group: 'New enquiries',
    audience: 'Lead',
    trigger: 'A Facebook or Instagram lead form arrives with a UK mobile and a "yes" to WhatsApp, and automatic first messages are switched on.',
    channels: ['WhatsApp'],
    wording: `WhatsApp template chosen for the ad the lead came from (live setting: "Martyn GoodWe Top 5" ad uses new_enquiry_welcome); other ads use the general first message from WhatsApp templates → Use for, else the template named in WHATSAPP_DEFAULT_TEMPLATE.
Ready-made wording of new_enquiry_welcome:
Hi {first}, thanks for your enquiry about {interest} with Heliaxis. When’s a good time for a quick call? Or just reply here with any questions.
[Call me today] [Message me instead] [Call me tomorrow]`,
    timing: 'A random 8 to 13 minutes after the lead arrives (setting minMinutes/maxMinutes). If it arrives in quiet hours (21:00 to 08:45 UK) it waits until the morning plus up to 20 minutes.',
    offSwitch: 'Currently OFF in the database ("auto": false in cms_kv whatsapp-first-messages). Turn off: WhatsApp templates → First messages, and make sure WHATSAPP_AUTO_FIRST_MESSAGE in Vercel is not "true" (that env var forces it on and was not checked). Cancel one: the Cancel button in that chat.',
    respectsOptOut: 'yes',
    files: ['src/lib/whatsapp/lead-ads.ts', 'src/lib/whatsapp/inbox.ts', 'src/lib/whatsapp/first-messages.ts', 'src/lib/whatsapp/first-messages-shared.ts', 'src/lib/whatsapp/templates-shared.ts'],
    loggedAs: 'whatsapp_outbox (kind intro, status sent) then whatsapp_messages (direction out, kind template, sent_by empty, via empty). Nothing in whatsapp_messages marks it as automatic, so use whatsapp_outbox.',
    risks: [
      { level: 'medium', note: 'Today the team sends these first messages by hand (35 in 30 days, none automatic), so turning "auto" on, or the Vercel env var being on, would start messages going that you are not currently seeing.' },
      { level: 'medium', note: 'The wording is whichever template is picked per ad, so a wrong or retired ad template goes out without anyone reading it.' },
      { level: 'low', note: 'If the lead also gets the website receipt email or a call from the team, they hear from you three ways about one enquiry.' },
    ],
  },
  {
    id: 'crm-follow-up-sequence',
    name: 'Follow-up sequence for leads who have not replied',
    group: 'New enquiries',
    audience: 'Lead',
    trigger: 'A job still at Lead or Contacted stage, created in the last 45 days, with no reply from the customer, and the sequence switched on.',
    channels: ['WhatsApp', 'Email'],
    wording: `Step 1 (WhatsApp, 24 hours after the job was created):
Hi {first_name}, just checking you saw our message about your enquiry? Happy to answer any questions, or just reply here to book a free survey.

Step 2 (Email, 72 hours, subject "Your Heliaxis enquiry"):
Hi {first_name},

Thanks again for your enquiry. If you’d like to book a free survey, just reply with a couple of days and times that suit you.

Any questions, just reply to this email.

The Heliaxis team`,
    timing: 'Checked every minute, never in quiet hours (21:00 to 08:45 UK). Stops as soon as the customer replies on WhatsApp.',
    offSwitch: 'Currently OFF ("sequenceEnabled": false in cms_kv crm-settings). Switch: CRM → Settings → follow-up sequence.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts', 'src/lib/crm/settings-shared.ts'],
    loggedAs: 'crm_activities "Follow-up N sent (WhatsApp / email, reason)"; whatsapp_messages via "sequence"; crm_emails. Position kept in crm_projects.sequence_step.',
    risks: [
      { level: 'medium', note: 'If WhatsApp is blocked (for example the customer replied STOP) the same message goes by email instead, so a STOP only stops WhatsApp, not this.' },
      { level: 'medium', note: 'The email step has no unsubscribe link, and a reply on email (not WhatsApp) does not stop the sequence.' },
      { level: 'low', note: 'It is off now, so no risk today, but if it is switched on, every lead from the last 45 days still at Lead or Contacted would start receiving it at once.' },
    ],
  },

  /* ───────────────────────────── WhatsApp ───────────────────────────── */
  {
    id: 'smart-replies',
    name: 'Smart replies (keyword answers)',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A customer sends a WhatsApp containing a keyword from an enabled rule.',
    channels: ['WhatsApp'],
    wording: `Only one rule exists in the live database, "Air source heat pumps" (keywords: air source, airsource, heat pump, heatpump, ashp):
Yes, of course — we install air source heat pumps, and we're MCS accredited to do so. Could you tell me roughly how big your property is and how it's heated at the moment? Then I can give you an idea of cost.`,
    timing: 'A random 4 to 5 minutes after their message (rule delay), held until the morning if it falls in quiet hours. Not sent if a person replied in the last 2 hours, or if the same rule already answered in the last 24 hours.',
    offSwitch: 'Disable a rule in Smart replies, or set wa_auto_off on the lead (stops smart replies and the call-back reply for that lead only). Cancel one: the "Cancel reply" button on the push notification.',
    respectsOptOut: 'yes',
    files: ['src/lib/whatsapp/inbox.ts', 'src/lib/whatsapp/shared.ts'],
    loggedAs: 'whatsapp_outbox (kind reply, rule_id) then whatsapp_messages (rule_id set).',
    risks: [
      { level: 'medium', note: 'The reply claims MCS accreditation for heat pumps; check that is still true before it answers anyone.' },
      { level: 'low', note: 'No smart reply has been sent in the last 30 days, so it is quiet, but any message with "heat pump" in it triggers it, even from someone who is just answering a question.' },
    ],
  },
  {
    id: 'call-back-reply',
    name: 'Reply to "Call me today / tomorrow"',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A customer answers "Call me today" or "Call me tomorrow" (the buttons on the welcome message, or a short message saying the same).',
    channels: ['WhatsApp'],
    wording: `Written by an AI in the owner's own voice, kept short, with no times, prices or links. If the AI is unavailable or its answer fails the safety check, this goes:
No problem, {first}. I’ll give you a call {today|tomorrow}.`,
    timing: 'A random 4 to 10 minutes later, held until the morning in quiet hours. Not sent if a person replied in the last 2 hours or something is already queued.',
    offSwitch: 'Set wa_auto_off on the lead, or cancel from the "Cancel reply" button. No global switch: needs a code change.',
    respectsOptOut: 'yes',
    files: ['src/lib/whatsapp/call-reply.ts', 'src/lib/whatsapp/call-back.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'whatsapp_outbox (kind reply, no rule_id, reply_to set) then whatsapp_messages (no marker: sent_by empty, via empty). A call task is also added with source_key callback:<message id>.',
    risks: [
      { level: 'medium', note: 'The AI writes the words, so what the customer reads is not fixed; it promises a call, so someone must actually ring them that day.' },
      { level: 'low', note: 'In the sent log this reply looks the same as a first message, because the message row carries no automatic marker.' },
    ],
  },
  {
    id: 'whatsapp-chaser',
    name: 'Chaser when a customer goes quiet',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'Someone on the team sends a message containing a "?" (from HAP or typed in the WhatsApp Business app), or a smart reply with a follow-up time is sent, and the customer does not reply.',
    channels: ['WhatsApp'],
    wording: `Inside the 24 hour window (the settings default):
Hi {first_name}, just checking you saw my last message? No rush — whenever you get a minute.
After the window has closed it goes as a template instead: the chase template if set, else WHATSAPP_CHASE_TEMPLATE, else the first-message template (WHATSAPP_DEFAULT_TEMPLATE). The live database has no saved chaser settings, so the defaults above apply.`,
    timing: '12 hours after our message, never 21:00 to 08:45 UK, and not before 10:00 the next morning if our message went after 18:00. Moved earlier so it stays inside the free 24 hour window. Live data: chasers went out between 08:46 and 08:55 UK.',
    offSwitch: 'Smart replies → Chasers → "chaseQuestions" off (cms_kv whatsapp-settings; defaults to on). Replying cancels it. wa_auto_off does NOT stop chasers.',
    respectsOptOut: 'yes',
    files: ['src/lib/whatsapp/inbox.ts', 'src/lib/whatsapp/schedule.ts', 'src/lib/whatsapp/settings-shared.ts'],
    loggedAs: 'whatsapp_outbox (kind chase, chase_step) then whatsapp_messages (via "chase").',
    risks: [
      { level: 'medium', note: 'If WHATSAPP_CHASE_TEMPLATE is not set, a chaser sent after 24 hours uses the "thanks for your enquiry" first-message template, which reads wrongly to someone you are already talking to (env not checked).' },
      { level: 'medium', note: 'Any message with a "?" in it starts a chaser, including ordinary chat with a customer who is mid-job, and the per-lead "automatic off" switch does not stop it.' },
      { level: 'low', note: 'The team is not told a chaser is about to go; they only hear "Chased {name}" afterwards.' },
    ],
  },
  {
    id: 'whatsapp-final-nudge',
    name: 'Final nudge after the first chaser',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'The first chaser has gone and the customer still has not replied, and a final nudge time is set.',
    channels: ['WhatsApp'],
    wording: 'Same wording as the chaser (settings chaseText), normally as a paid template because the free window has closed.',
    timing: 'The set number of hours after the first chaser (finalNudgeHours), with the same quiet-hours and evening rules. It does not try to stay inside the free window.',
    offSwitch: 'Currently OFF (finalNudgeHours is 0 by default and there is no saved setting). Set it back to 0 in Smart replies → Chasers.',
    respectsOptOut: 'yes',
    files: ['src/lib/whatsapp/inbox.ts', 'src/lib/whatsapp/settings-shared.ts'],
    loggedAs: 'whatsapp_outbox (kind chase, chase_step 2) then whatsapp_messages (via "chase").',
    risks: [{ level: 'low', note: 'Off today. If it is turned on it costs a paid template each time and reads as a second chase.' }],
  },
  {
    id: 'whatsapp-stop-start-confirmation',
    name: 'STOP and START confirmation',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A customer replies exactly STOP, Stop., unsubscribe, stop all or opt out (or START).',
    channels: ['WhatsApp'],
    wording: `STOP: You won’t get any more automatic WhatsApp messages from us. Reply START to turn them back on.
START: Thanks, automatic WhatsApp messages from us are back on. Reply STOP at any time to turn them off.`,
    timing: 'Straight away, once (not repeated if they were already stopped).',
    offSwitch: 'No switch: needs a code change.',
    respectsOptOut: 'n/a',
    files: ['src/lib/whatsapp/permission.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'whatsapp_messages (via "stop-reply"); crm_activities "Replied STOP…". The STOP itself sets enquiries.whatsapp_opt_in false, source stop-reply.',
    risks: [
      { level: 'high', note: 'Only the exact words above count as a STOP. "Please stop messaging me" or "stop texting" are not recognised, so the customer keeps getting automatic messages.' },
      { level: 'medium', note: 'A STOP only stops WhatsApp. The same reminders and review requests still go by email, and texts have no STOP at all.' },
    ],
  },
  {
    id: 'whatsapp-undeliverable-text-fallback',
    name: 'Text message instead of an undelivered WhatsApp',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A WhatsApp that a team member sent bounces because the number is not on WhatsApp.',
    channels: ['SMS'],
    wording: `The same words the team member wrote, button labels removed. If the original had buttons, this is added at the end:
Reply to this text or call us on 01633 965205.
(Cut to 900 characters. Sent from the name "Heliaxis".)`,
    timing: 'Straight away when WhatsApp reports the failure, once per message. Not held for quiet hours.',
    offSwitch: 'No switch: needs a code change. It only goes if the SMS Works keys are set. Automatic messages are never turned into texts.',
    respectsOptOut: 'no',
    files: ['src/lib/whatsapp/sms-fallback.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'whatsapp_messages (via "sms-fallback", wa_message_id "sms:<original id>", body starts "Text message instead of WhatsApp:").',
    risks: [
      { level: 'medium', note: 'The text does not check for a STOP or for WhatsApp permission, because a person wrote the original, but a customer who has said STOP could still get a text.' },
      { level: 'low', note: 'The text cannot be replied to (it comes from a name, not a number), which is why it adds the phone number.' },
    ],
  },
  {
    id: 'whatsapp-scheduled-and-late-night',
    name: 'Send later and late-night messages',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A team member presses Send after 20:30 or before 07:00 (the late-night rule), or chooses Send later.',
    channels: ['WhatsApp'],
    wording: 'Exactly what the team member wrote, sent in their name.',
    timing: 'At 07:00 UK for late-night sends, or the chosen time (up to 28 days ahead). Not held by quiet hours.',
    offSwitch: 'Late-night rule: lateRule in Smart replies settings (on by default). Cancel one in the chat, or it is cancelled automatically if the customer replies STOP.',
    respectsOptOut: 'partly',
    files: ['src/lib/whatsapp/inbox.ts', 'src/lib/whatsapp/schedule.ts', 'src/lib/whatsapp/send-later.ts'],
    loggedAs: 'whatsapp_outbox (kind scheduled, sent_by = author) then whatsapp_messages (sent_by = author).',
    risks: [
      { level: 'medium', note: 'When it finally goes, it skips the permission check and the quiet-hours check, so a scheduled message to someone who has since gone cold or objected can still go out.' },
      { level: 'low', note: 'A scheduled message stays scheduled even after the customer replies; only its author is told.' },
    ],
  },
  {
    id: 'estimate-whatsapp-reply',
    name: 'Estimate PDF sent back on WhatsApp',
    group: 'WhatsApp',
    audience: 'Lead',
    trigger: 'A customer sends a WhatsApp containing an estimate reference (HX-EST-…), for example from the "Get it on WhatsApp now" button.',
    channels: ['WhatsApp'],
    wording: `Document: Heliaxis solar estimate {reference}.pdf
Caption: Here is your Heliaxis solar estimate (ref {reference}). Reply here with any questions or to book your free survey.`,
    timing: 'Straight away, only inside the 24 hour window they just opened.',
    offSwitch: 'No switch: needs a code change.',
    respectsOptOut: 'no',
    files: ['src/lib/estimator/quote-whatsapp.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'whatsapp_messages (via "estimator-quote", kind document); estimator_quotes.sends.',
    risks: [{ level: 'low', note: 'It replies to anyone who types a valid reference, even someone who replied STOP earlier; the customer asked for it, so the risk is small.' }],
  },

  /* ───────────────────────────── Surveys & appointments ───────────────────────────── */
  {
    id: 'appointment-confirmation',
    name: 'Appointment booked: email, WhatsApp and text',
    group: 'Surveys & appointments',
    audience: 'Lead',
    trigger: 'A survey is booked online by the customer or by staff (automatic notices switched on, "apptNotices").',
    channels: ['Email', 'WhatsApp', 'SMS'],
    wording: `Email (with a calendar file), subject: Your Heliaxis survey: {Weekday D Month}, {HH:MM}
Hi {first}, Your free survey is booked. [When / Where / Who / What]. We look at your roof, shading, electrics and meter, and talk through what suits you. You get a fixed price in writing afterwards. No obligation and no pushy sales. Could you check the pin location, and confirm it, so we can find you first time around? … Need to change the time? Just reply to this email, or ring us on 01633 965205 and we’ll sort it. Kind regards, The Heliaxis team

WhatsApp (template survey_location):
Hi {first}, thank you for your time. I look forward to meeting you on {date} at {time}.

I would be grateful if you could check the pin location at the link below and confirm, so I can find you first time around.
{map link}

Kind regards,
{surveyor}, Heliaxis

Text (only if WhatsApp could not go or was not delivered): Hi {first}, thanks for your time. I look forward to meeting you on {date} at {time}. Please check the pin at {link} so I can find you first time. {surveyor}, Heliaxis`,
    timing: 'Straight away after booking, any hour (no quiet-hours check). Once per booking.',
    offSwitch: 'CRM → Settings → automatic appointment messages (apptNotices), and the three channel ticks apptEmail, apptWhatsapp, apptSms (all on today).',
    respectsOptOut: 'partly',
    files: ['src/lib/booking/appointment-notify.ts', 'src/lib/booking/appointment-email.ts', 'src/lib/booking/appointment-text.ts', 'src/lib/booking/book.ts'],
    loggedAs: 'crm_emails (subject "Your Heliaxis survey…"); whatsapp_messages (via "appointment:<booking id>"); SMS only in crm_activities ("📲 Appointment … sent automatically"); survey_bookings.notified_at and sms_fallback_at.',
    risks: [
      { level: 'high', note: 'One booking sends email, WhatsApp and then the separate "booking confirmation" below, so the customer got three messages within one minute on 16 November.' },
      { level: 'medium', note: 'The text part ignores WhatsApp permission and STOP, and is not saved in the chat or any message table, only as a note on the job.' },
    ],
  },
  {
    id: 'appointment-text-after-whatsapp-fails',
    name: 'Text after an appointment WhatsApp is not delivered',
    group: 'Surveys & appointments',
    audience: 'Lead',
    trigger: 'The appointment WhatsApp is accepted but WhatsApp later reports it as undelivered.',
    channels: ['SMS'],
    wording: 'Hi {first}, thanks for your time. I look forward to meeting you on {date} at {time}. Please check the pin at {link} so I can find you first time. {surveyor}, Heliaxis',
    timing: 'Straight away when WhatsApp reports the failure, once per booking.',
    offSwitch: 'CRM → Settings → apptSms (on today).',
    respectsOptOut: 'no',
    files: ['src/lib/booking/appointment-notify.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'crm_activities ("WhatsApp wasn’t delivered for the … appointment. Text sent to …"); survey_bookings.sms_fallback_at. Not in whatsapp_messages.',
    risks: [{ level: 'low', note: 'The customer may already have received the email as well, so the text is a third copy of the same booking.' }],
  },
  {
    id: 'survey-booking-confirmation',
    name: 'Survey booking confirmation (CRM countdown)',
    group: 'Surveys & appointments',
    audience: 'Lead',
    trigger: 'A survey date is set on a job (checked every minute). Sent again if the start time changes.',
    channels: ['WhatsApp', 'Email'],
    wording: `Hi {first}, your Heliaxis survey is booked for {Weekday D Month} at {HH:MM}. We'll send you a reminder nearer the time. Need to change it? {booking link} You can see all your details here: {portal link}
WhatsApp outside the 24 hour window uses template survey_reminder with "booked for {date}" and the time filled in. If WhatsApp is not allowed or possible, the same words go by email (subject: Your Heliaxis survey).`,
    timing: 'Within a minute of the date being set, but never 21:00 to 08:45 UK (it waits until the morning).',
    offSwitch: 'No on/off switch for the confirmation: needs a code change. Reminder days (surveyReminderDays) can be emptied but that does not stop this one.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts'],
    loggedAs: 'crm_projects.reminders_sent key "survey-booked:<ISO start>"; crm_activities "WhatsApp: survey booking confirmation sent"; whatsapp_messages (via "reminder"); crm_emails.',
    risks: [
      { level: 'high', note: 'This duplicates the appointment email and WhatsApp that go when the survey is booked, so the customer hears the same news two or three times.' },
      { level: 'medium', note: 'Each change to the start time, even by a few minutes, sends another confirmation.' },
      { level: 'medium', note: 'If WhatsApp is blocked it falls back to email, so a customer who replied STOP still receives it.' },
    ],
  },
  {
    id: 'survey-reminders',
    name: 'Survey reminders (day before and morning of)',
    group: 'Surveys & appointments',
    audience: 'Lead',
    trigger: 'A survey is booked; reminders at the days set in CRM settings (live: 1 day and 0 days before).',
    channels: ['WhatsApp', 'Email'],
    wording: `1 day before: Hi {first}, just 1 day to go until your Heliaxis survey — {Weekday D Month} at {HH:MM}. It helps if we can see your fuse box, meter and loft. Any questions, just reply here. {booking link} {portal link}
Morning of: Hi {first}, really looking forward to meeting you today. Just to remind you, your Heliaxis survey is at {HH:MM}. It helps if we can see your fuse box, meter and loft. Any questions, just reply here. {portal link}
Outside the 24 hour window: template survey_reminder ("Hi {1}, a reminder that your Heliaxis survey is {2} — {3}. Reply here with any questions.") or survey_today for the morning one. Falls back to email if WhatsApp is not allowed.`,
    timing: 'At the "reminder hour" (live: 09:00 UK) on the day, skipped if the job was booked too late. Never in quiet hours. A reminder more than 6 hours late is dropped.',
    offSwitch: 'CRM → Settings → survey reminder days (live: [1, 0]); empty it to stop them. Jobs "on hold" get none.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts', 'src/lib/crm/settings-shared.ts'],
    loggedAs: 'crm_projects.reminders_sent key "survey-<n>:<date>"; crm_activities "WhatsApp: “tomorrow” survey reminder sent"; whatsapp_messages (via "reminder"); crm_emails.',
    risks: [
      { level: 'medium', note: 'A STOP reply only stops the WhatsApp copy; the same reminder is then emailed.' },
      { level: 'low', note: 'A reminder is marked sent before it is sent, so if the send fails it is never retried.' },
    ],
  },
  {
    id: 'survey-link-by-hand',
    name: 'Survey booking link after a call',
    group: 'Surveys & appointments',
    audience: 'Lead',
    trigger: 'A team member presses "Send survey link" on a job and ticks WhatsApp, text and/or email. (Staff-triggered, listed so it is in the log.)',
    channels: ['WhatsApp', 'SMS', 'Email'],
    wording: `WhatsApp (template survey_booking_link): Hi {first}, thanks for your time on the phone just now. Please use the link below to book a survey for your home: {link} Any questions, just reply here. Kind regards, {staff first name}, Heliaxis
Text: Hi {first}, thanks for your time on the phone just now. Please use this link to book a survey for your home: {link} Any questions, call us on 01633 965205. {staff}, Heliaxis
Email subject: Book your survey with Heliaxis`,
    timing: 'Straight away when pressed. Optionally adds a "check they have booked" reminder for staff.',
    offSwitch: 'Only goes when a person presses it.',
    respectsOptOut: 'partly',
    files: ['src/lib/booking/survey-link-send.ts', 'src/lib/booking/survey-link-text.ts', 'src/app/api/crm/booking/send/route.ts'],
    loggedAs: 'crm_activities "Survey booking link: …"; whatsapp_messages (via "survey-link" or "sms"); email is not saved in crm_emails.',
    risks: [{ level: 'low', note: 'The link email is not filed on the customer record, so the sent log cannot show it except from the job note.' }],
  },

  /* ───────────────────────────── Quotes & estimates ───────────────────────────── */
  {
    id: 'estimator-quote-delivery',
    name: 'Solar estimator quote (email and WhatsApp)',
    group: 'Quotes & estimates',
    audience: 'Lead',
    trigger: 'A visitor finishes the solar estimator and asks for their full quote by email, WhatsApp or both.',
    channels: ['Email', 'WhatsApp'],
    wording: `Email, subject: Your Heliaxis solar estimate — {reference}
"Hi {first}, Thanks for using our solar estimator. Your estimate is attached as a PDF." plus the headline figures and an unsubscribe link.
WhatsApp (template estimate_ready, PDF as header):
Hi {first}, here is your solar estimate from Heliaxis (ref {reference}). Reply here with any questions or to book your free survey.`,
    timing: 'Straight away after the PDF is made. Not held for quiet hours.',
    offSwitch: 'No switch: needs a code change (WHATSAPP_ESTIMATE_TEMPLATE names the template).',
    respectsOptOut: 'partly',
    files: ['src/lib/estimator/quote-send.ts', 'src/lib/estimator/quote-whatsapp.ts', 'src/lib/estimator/quote-email.ts', 'src/app/api/estimator/quote/route.ts'],
    loggedAs: 'estimator_quotes.sends (channel, ok, error); crm_emails; whatsapp_messages (via "estimator-quote"). No estimator quotes exist in the database yet.',
    risks: [
      { level: 'medium', note: 'Asking for the quote on WhatsApp counts as permission, and it is recorded before the STOP check, so it can lift an earlier opt-out record for that enquiry.' },
      { level: 'low', note: 'The form says "we will send the odd follow-up about your quote", but no code sends any follow-ups, so that promise is not backed by anything.' },
    ],
  },

  /* ───────────────────────────── Customer jobs & portal ───────────────────────────── */
  {
    id: 'install-booking-confirmation',
    name: 'Installation booking confirmation (CRM countdown)',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'An installation date is set on a job (checked every minute). Sent again if the start time changes.',
    channels: ['WhatsApp', 'Email'],
    wording: `Hi {first}, your Heliaxis installation is booked for {Weekday D Month} at {HH:MM}. We'll send you a reminder nearer the time. You can see all your details here: {portal link}
Template install_reminder outside the 24 hour window; falls back to email (subject: Your Heliaxis installation) if WhatsApp is not allowed.`,
    timing: 'Within a minute of the date being set, but never 21:00 to 08:45 UK (so it can arrive the next morning).',
    offSwitch: 'No on/off switch for the confirmation: needs a code change.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts'],
    loggedAs: 'crm_projects.reminders_sent key "install-booked:<ISO start>"; crm_activities "WhatsApp: installation booking confirmation sent"; whatsapp_messages (via "reminder").',
    risks: [
      { level: 'high', note: 'When staff confirm the date, the customer already gets "Installation confirmed" by email and WhatsApp, then this confirmation arrives later (seen on 1 and 2 December), so they are told twice.' },
      { level: 'medium', note: 'Each change to the install time sends another confirmation.' },
    ],
  },
  {
    id: 'install-reminders',
    name: 'Installation reminders (7, 3 and 1 days before)',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'An installation is booked; reminders at the days in CRM settings (live: 7, 3 and 1).',
    channels: ['WhatsApp', 'Email'],
    wording: `Hi {first}, just {n} day(s) to go until your Heliaxis installation — {Weekday D Month} at {HH:MM}. [1 day or less: Please make sure we can get to the loft / install areas, and that someone over 18 is home.] Any questions, just reply here. {portal link}
Template install_reminder: Hi {1}, a reminder that your Heliaxis installation is {2} — {3}. Reply here with any questions.
Email subject: Your Heliaxis installation (used if WhatsApp is not allowed).`,
    timing: 'At the reminder hour (live: 09:00 UK), never in quiet hours, dropped if more than 6 hours late. Jobs on hold get none.',
    offSwitch: 'CRM → Settings → install reminder days (live: [7, 3, 1]); empty it to stop them.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts'],
    loggedAs: 'crm_projects.reminders_sent key "install-<n>:<date>"; crm_activities; whatsapp_messages (via "reminder").',
    risks: [
      { level: 'medium', note: 'The wording says "someone over 18 is home" and has no phone number to rearrange; make sure that is still your rule.' },
      { level: 'low', note: 'A 3 day reminder after a 7 day one is fine, but a reminder is marked sent before it is sent, so a failed send is never retried.' },
    ],
  },
  {
    id: 'install-date-confirmation',
    name: 'Installation date confirmed, proposed or pin request (by staff)',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'A team member confirms an installation date, suggests another one, or asks for the property pin.',
    channels: ['Email', 'WhatsApp', 'SMS'],
    wording: `Confirm: Hi {first}, thanks for choosing a date. I'm pleased to confirm your installation for {date}. So our installers find you first time, please confirm exactly where the property is: tap {pin link}, check the pin and move it if it isn't quite right. Any questions, just reply here. {staff}, Heliaxis
Propose: Hi {first}, thanks for your preferred date of {their date}. Unfortunately we can't do that day. Could we do {date} instead? Just reply to let me know if that works, or suggest another day that suits you. {staff}, Heliaxis
Pin request: Hi {first}, so our installers find you first time, please confirm the location of your property on the map: {pin link}. It takes a few seconds: check the pin and move it if it isn't quite right. {staff}, Heliaxis`,
    timing: 'Straight away when pressed, even in quiet hours.',
    offSwitch: 'Only goes when a person presses it.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/install-date.ts'],
    loggedAs: 'crm_activities (subject then channel results); whatsapp_messages (via "install-date"); the email is sent but not saved in crm_emails.',
    risks: [
      { level: 'medium', note: 'Email and WhatsApp both always go with the same words, so every customer with both gets it twice by design.' },
      { level: 'low', note: 'The email is not filed on the customer record, so only the job note shows it was sent.' },
    ],
  },
  {
    id: 'pin-request-auto',
    name: 'Ask the customer to confirm their property pin',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'The customer pays their deposit (Stripe), picks an installation date, or accepts a quote with no deposit. Once per job.',
    channels: ['Email', 'WhatsApp', 'SMS'],
    wording: `Hi {first}, {Thank you for your payment. | Thanks for choosing a date. | Thank you for accepting your quote. }So our installers find you first time, please confirm the location of your property on the map: {pin link}. It takes a few seconds: check the pin and move it if it isn't quite right. The Heliaxis team
Email subject: Please confirm the location of your property`,
    timing: 'Straight away, at any hour (a payment at 2am sends it at 2am). Once per job (key pin-asked:<job> in cms_kv). Not sent if a pin is already confirmed.',
    offSwitch: 'No switch: needs a code change.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/install-date.ts', 'src/app/api/stripe/webhook/route.ts', 'src/app/api/my/[token]/install-dates/route.ts', 'src/app/api/my/[token]/accept/route.ts'],
    loggedAs: 'crm_activities "Please confirm the location of your property: …"; cms_kv key pin-asked:<project id>; whatsapp_messages (via "install-date"); crm_emails not saved.',
    risks: [
      { level: 'medium', note: 'It has no quiet-hours check, so it can land in the middle of the night, and it arrives on top of the install-date confirmation (seen on 1 December within the same minute).' },
      { level: 'low', note: 'Email and WhatsApp both send the same words.' },
    ],
  },
  {
    id: 'portal-document-summary',
    name: 'New documents in your portal',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'Documents become visible in a customer portal; one summary per job after 30 quiet minutes.',
    channels: ['Email', 'SMS'],
    wording: `Email, subject: We’ve added a document to your project  (or "We’ve added {n} documents to your project")
Hi {first}, We’ve added “{document}” to your project. Open your project to view or download it. [See your documents]
Text: Heliaxis: We’ve added {n} documents to your project: {A, B and 3 more}. See them here: {portal link}`,
    timing: 'Checked every minute; goes 30 minutes after the last document, any hour (no quiet-hours check).',
    offSwitch: 'Cover documents so they are not announced ("tell the customer" tick on the upload, or the handover pack send). No global switch: needs a code change.',
    respectsOptOut: 'no',
    files: ['src/lib/crm/portal-notify.ts', 'supabase/portal-doc-notices.sql', 'src/app/api/cron/whatsapp-outbox/route.ts'],
    loggedAs: 'portal_doc_notices (sent_at, covered); site_events type "portal_notify"; the email is saved as crm_emails ("We’ve added a document…").',
    risks: [
      { level: 'medium', note: 'The text has no opt-out and does not check any permission or quiet hours, so a document filed in the evening texts the customer then.' },
      { level: 'low', note: 'It can arrive just after a handover pack message that already told them about the same documents.' },
    ],
  },
  {
    id: 'portal-reply-notice',
    name: 'Reply to a portal message',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'A team member replies to a customer’s message in their portal.',
    channels: ['Email', 'SMS'],
    wording: `Email subject: You have a new message from Heliaxis
Hi {first}, We have replied to your message. Open your project to read it and reply. [Read our reply]
Text: Heliaxis: We have replied to your message. Read it here: {portal link}`,
    timing: 'Straight away. The text is limited to one per job every 30 minutes; every reply is emailed.',
    offSwitch: 'Only goes when staff reply. No switch: needs a code change.',
    respectsOptOut: 'no',
    files: ['src/lib/crm/portal-notify.ts', 'src/app/api/crm/projects/[id]/portal-messages/route.ts'],
    loggedAs: 'site_events type "portal_notify" (channel, kind); the email is not saved in crm_emails.',
    risks: [{ level: 'low', note: 'The text has no opt-out line and no permission check.' }],
  },
  {
    id: 'portal-sign-in-code',
    name: 'Portal sign-in code',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'A customer asks for a sign-in code on the customer portal.',
    channels: ['SMS', 'Email'],
    wording: `Text: Your Heliaxis code is {code}. It lasts 10 minutes. Don’t share it: we will never ask you for it.
Email subject: {code} is your Heliaxis code. "Your code to open your Heliaxis project is {code}. It lasts 10 minutes. If you didn’t ask for it, you can ignore this email."`,
    timing: 'Straight away when asked. Limited to 4 codes per job in 15 minutes and 8 per connection in an hour.',
    offSwitch: 'Not a marketing message; goes only when the customer asks.',
    respectsOptOut: 'n/a',
    files: ['src/lib/crm/portal-codes.ts', 'src/app/api/portal/login/request/route.ts'],
    loggedAs: 'portal_login_codes (hash only, channel, sent_to masked). The message itself is not stored.',
    risks: [{ level: 'low', note: 'Someone who knows a customer’s postcode and surname can make us text or email that customer a code; the rate limit caps how often.' }],
  },
  {
    id: 'handover-pack-message',
    name: 'Handover pack ready, and "document added" notices',
    group: 'Customer jobs & portal',
    audience: 'Customer',
    trigger: 'A team member sends the handover pack, or ticks "tell the customer" on a document.',
    channels: ['WhatsApp', 'Email'],
    wording: `WhatsApp (template handover_pack_ready): Hi {first}, your Heliaxis handover pack is ready. Your certificates, warranties and guides are all in one place here: {link} (or any time at {site}/my with your postcode and your project number, surname or inverter serial number). Any questions, just reply here.
Added document (text only, inside the 24 hours): Hi {first}, we’ve added your {document} to your Heliaxis handover pack: {link} Any questions, just reply here.
Email subjects: Your Heliaxis handover pack / We’ve added your {document} to your handover pack`,
    timing: 'Straight away, or held to the next morning if it would go in the evening/night (evening rule), then sent by the 5-minute site job.',
    offSwitch: 'Only goes when staff send it; choose the channels on the send screen.',
    respectsOptOut: 'partly',
    files: ['src/lib/handover/server.ts', 'src/app/api/cron/site/route.ts'],
    loggedAs: 'crm_activities "Handover pack sent to the customer (…)"; handover_packs.queued/sent_at; whatsapp_messages (via "handover").',
    risks: [{ level: 'low', note: 'The email says "one of the team will be in touch to go through it with you", which is a promise someone has to keep.' }],
  },

  /* ───────────────────────────── Reviews ───────────────────────────── */
  {
    id: 'review-request-auto',
    name: 'Review request after a job is complete',
    group: 'Reviews',
    audience: 'Customer',
    trigger: 'A job is marked Complete, a set number of days earlier (live: 2 days), and a review link is set.',
    channels: ['WhatsApp', 'Email'],
    wording: `Hi {first}, thank you for choosing Heliaxis! If you're happy with your installation, would you mind leaving us a quick Google review? It really helps a small local business: {review link}
Template review_request: Hi {1}, thank you for choosing Heliaxis! If you’re happy with your installation, would you leave us a quick review? {2} It really helps a small local business.
Email subject: Thank you from Heliaxis (used if WhatsApp is not allowed).`,
    timing: 'At or after the reminder hour (live: 09:00 UK), never in quiet hours. Only jobs completed in the last (delay + 14) days.',
    offSwitch: 'Clear the review link in CRM → Settings (crm-settings reviewUrl); with no link nothing goes. Live link is set, so it is on.',
    respectsOptOut: 'partly',
    files: ['src/lib/crm/automation.ts'],
    loggedAs: 'crm_projects.reminders_sent key "review"; crm_activities "WhatsApp: review request sent"; whatsapp_messages (via "review"). Not in review_requests.',
    risks: [
      { level: 'high', note: 'Two different Google review links are saved (the CRM one ends …EAI, the Reviews page one ends …EBM and is built oddly), so at least one is probably wrong; check both before the first job completes.' },
      { level: 'medium', note: 'It asks only people who are "happy", every time, and it is separate from the manual review request, so a customer can be asked twice.' },
      { level: 'low', note: 'No job has been completed in the last 60 days, so it has not run yet and nothing has been tested live.' },
    ],
  },
  {
    id: 'review-request-manual',
    name: 'Review request sent by staff (email or text)',
    group: 'Reviews',
    audience: 'Customer',
    trigger: 'A team member picks "email" or "text" in CRM → Reviews for a customer. (Staff-triggered.)',
    channels: ['Email', 'SMS'],
    wording: `Text: Hi {first}, thanks for choosing Heliaxis. If you have two minutes, we would really value your feedback: {link}  Thank you.
Email subject: Hey {first}, can I be cheeky?
Thank you for choosing Heliaxis. If you have two minutes, a review helps other people deciding who to trust with their roof, and it tells us what we got right and what we can do better. You can review us on Google or Trustpilot, or tell us privately if you would rather. Whatever you say, we would like to hear it.`,
    timing: 'Straight away when pressed.',
    offSwitch: 'Only goes when a person presses it.',
    respectsOptOut: 'no',
    files: ['src/app/api/crm/reviews/route.ts', 'src/lib/reviews/server.ts', 'src/lib/reviews/shared.ts'],
    loggedAs: 'review_requests (channel, sent_at, token); whatsapp_messages (via "sms") for texts; crm_activities.',
    risks: [{ level: 'low', note: 'It does not check whether the customer was already asked automatically, so they can get two requests for one job.' }],
  },

  /* ───────────────────────────── Staff & subcontractors ───────────────────────────── */
  {
    id: 'staff-new-lead-alerts',
    name: 'Team alerts for new enquiries and Meta leads',
    group: 'Staff & subcontractors',
    audience: 'Staff',
    trigger: 'A website enquiry, Meta lead or WhatsApp lead arrives.',
    channels: ['Email'],
    wording: 'Push: "New enquiry: {name} ({postcode})", "New Meta lead: {name}", "New WhatsApp lead: {name}". Email to ADMIN_EMAIL (default hello@heliaxis.co.uk), subject: New enquiry: {name} ({postcode}).',
    timing: 'Straight away, any hour.',
    offSwitch: 'No switch: needs a code change. Staff can mute push notifications on their device.',
    respectsOptOut: 'n/a',
    files: ['src/app/api/quote/route.ts', 'src/lib/whatsapp/lead-ads.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'notifications table (per person); the email is sent via Resend and is not stored.',
    risks: [{ level: 'low', note: 'If the website form email fails to send, the form tells the visitor it failed even though the enquiry was saved.' }],
  },
  {
    id: 'staff-speed-to-lead',
    name: 'Speed-to-lead and unanswered-message nudges',
    group: 'Staff & subcontractors',
    audience: 'Staff',
    trigger: 'A new lead has had no contact (live: 15 minutes), or a customer’s WhatsApp has had no answer (live: 30 minutes).',
    channels: [],
    wording: 'Push only. "{name} hasn’t been contacted — New enquiry 20 min ago — message them now." and "{name} is waiting for a reply — Their WhatsApp message has had no answer for 30 min."',
    timing: 'Checked every minute; the unanswered nudge is not sent in quiet hours.',
    offSwitch: 'CRM settings firstResponseMinutes (0 = off) and WhatsApp settings remindUnansweredMinutes (0 = off).',
    respectsOptOut: 'n/a',
    files: ['src/lib/crm/automation.ts', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'notifications table; crm_projects.first_response_alerted_at; enquiries.wa_reminded_at.',
    risks: [{ level: 'low', note: 'Staff only; nothing goes to the customer.' }],
  },
  {
    id: 'staff-follow-up-calls',
    name: 'Follow-up call tasks and survey-done checks',
    group: 'Staff & subcontractors',
    audience: 'Staff',
    trigger: 'A lead messaged on WhatsApp has not answered after 2 days (then 4 more), or a survey has passed with no result.',
    channels: [],
    wording: 'Task "Call {name}: WhatsApp sent 2 days ago, no reply" with a diary slot, and a push "Was {name}’s survey done?". Never messages the customer.',
    timing: 'Weekday mornings (follow-ups, at most 6 a day); survey check 3 hours after the survey should have finished.',
    offSwitch: 'No switch: needs a code change.',
    respectsOptOut: 'n/a',
    files: ['src/lib/crm/follow-up.ts', 'src/lib/crm/automation.ts'],
    loggedAs: 'tasks (source_key followup:<enquiry>:<round>); crm_activities "Follow-up: no reply to our WhatsApp…".',
    risks: [{ level: 'low', note: '12 of these were created in the last 30 days; they are staff tasks, not messages to customers.' }],
  },
  {
    id: 'site-strike-reminders',
    name: 'Scaffold strike photo requests and reminders',
    group: 'Staff & subcontractors',
    audience: 'Subcontractor',
    trigger: 'A scaffolder’s job passes its scaffold-down date.',
    channels: ['WhatsApp', 'Email'],
    wording: `WhatsApp (template site_strike_photos): Hi {first}, when the scaffold at {site} comes down, please take the photos in your job pack so we both have a record: {link} Thanks, the Heliaxis team.
Email subject: Scaffold down at {site}: photos please ({job ref})`,
    timing: 'From the working day after the down date, then on the owner’s reminder days (1, 3 and 5 working days unless changed). Held overnight by the evening rule. Run by the 5-minute site cron.',
    offSwitch: 'Site settings → strike reminder days. WhatsApp only if the trade ticked they are happy with job messages.',
    respectsOptOut: 'yes',
    files: ['src/lib/site/strike.ts', 'src/lib/site/send.ts', 'src/lib/site/messages.ts', 'src/lib/site/cron.ts'],
    loggedAs: 'site_messages (channel, kind strike, dedupe_key, status); site_events message_sent/message_failed.',
    risks: [{ level: 'low', note: 'The scaffolder is chased several times if the date is wrong, because it counts from the recorded down date.' }],
  },
  {
    id: 'site-trade-messages',
    name: 'Job pack, PO, clear to start, return to site and green light (by staff)',
    group: 'Staff & subcontractors',
    audience: 'Subcontractor',
    trigger: 'A team member sends a job pack, or the office reviews a trade’s sign-off.',
    channels: ['WhatsApp', 'Email'],
    wording: `Examples (templates site_job_pack, site_po_raised, site_clear_to_start, site_scaffold_hold, site_return_to_site, site_green_light): "Hi {first}, Heliaxis has booked you for the {work} at {site}. Your job pack, with everything you need on site, is here: {link} …Any questions, call us on 01633 965205." and "Hi {first}, good news: we’ve reviewed the photos and results for the {work} at {site} and given it the green light. Nothing needs putting right. Thanks, the Heliaxis team."`,
    timing: 'Straight away or held overnight by the evening rule; retried by the 5-minute site cron.',
    offSwitch: 'Only goes when staff act. Each template must be approved at Meta or it goes by email only.',
    respectsOptOut: 'yes',
    files: ['src/lib/site/send.ts', 'src/lib/site/messages.ts'],
    loggedAs: 'site_messages; site_events message_queued / message_sent / message_failed.',
    risks: [{ level: 'low', note: 'These go to trades, not customers; one site message exists in the database so far.' }],
  },
  {
    id: 'subcontractor-reminders-digest',
    name: 'Subcontractor reminder digest and NTP agreement emails',
    group: 'Staff & subcontractors',
    audience: 'Subcontractor',
    trigger: 'Daily run: a firm has documents, onboarding, insurance or an agreement outstanding; NTP agreements need signing or renewing.',
    channels: ['Email'],
    wording: 'Subject: "Action needed: {n} things to do for Heliaxis" or "Reminder: {n} things to do for Heliaxis"; NTP: "Please sign the Heliaxis NTP agreement ({ref})" / "Reminder: please sign your Heliaxis NTP agreement ({ref})". Heliaxis itself gets one summary: "Subcontractors: {n} things need you".',
    timing: 'Once a day at 07:00 UTC (Vercel cron /api/cron/subcontractor-expiry). Chase steps such as day 3, 7 and 14 after the invite.',
    offSwitch: 'Per firm "reminders paused" switch; terminated firms are skipped.',
    respectsOptOut: 'partly',
    files: ['src/lib/subcontractors/reminders.ts', 'src/lib/subcontractors/ntp.ts', 'src/app/api/cron/subcontractor-expiry/route.ts', 'vercel.json'],
    loggedAs: 'subcontractor_nudges (recorded before sending, removed if it fails).',
    risks: [{ level: 'low', note: 'Goes out through Resend from noreply@heliaxis.co.uk, so replies need a reply-to address that is monitored.' }],
  },
  {
    id: 'staff-reports-and-briefings',
    name: 'Staff reports and briefings (SEO, search, social, morning)',
    group: 'Staff & subcontractors',
    audience: 'Staff',
    trigger: 'Scheduled reports and alerts: weekly website health email, search report email, social-mention alerts, the 07:30 morning briefing push.',
    channels: ['Email'],
    wording: 'Subject examples: "Website health {score}/100" (push), the search report title with a PDF attached, social alert pushes, "Metis morning briefing" push.',
    timing: 'Search and social jobs run from Supabase every 10 minutes and every minute; the weekly SEO email says it runs "every Monday (vercel.json)" but vercel.json does not list it, so it has no trigger.',
    offSwitch: 'Search → Settings → Reports and alerts recipients; no switch for the others.',
    respectsOptOut: 'n/a',
    files: ['src/app/api/cron/seo-weekly/route.ts', 'src/lib/search/reporting/server.ts', 'src/lib/social/alerts.ts', 'src/lib/assistant/morning.ts', 'vercel.json'],
    loggedAs: 'notifications table; seo_report.sent_at; cron_runs for the site cron.',
    risks: [{ level: 'medium', note: 'The weekly website-health email is not scheduled anywhere, so it never runs unless someone calls it by hand.' }],
  },
  {
    id: 'trade-forms-and-eic-requests',
    name: 'Form requests to installers and EIC details requests',
    group: 'Staff & subcontractors',
    audience: 'Subcontractor',
    trigger: 'A team member asks an installer or electrician to fill in a form or certificate details. (Staff-triggered.)',
    channels: ['Email', 'WhatsApp'],
    wording: `Hi {first}, could you fill in the {form} for {address} ({job ref})? It takes a couple of minutes on your phone: {link}  Thanks, {staff} at Heliaxis
EIC: Please fill in an EIC ({number}) — "Hi {first}, {from} would like you to fill in the details for an Electrical Installation Certificate ({number}) … This link is for you only, so please don’t forward it."`,
    timing: 'Straight away when pressed.',
    offSwitch: 'Only goes when a person presses it.',
    respectsOptOut: 'partly',
    files: ['src/lib/requests/server.ts', 'src/lib/eic-manual/request.ts'],
    loggedAs: 'form request rows with token; the email itself is not stored.',
    risks: [{ level: 'low', note: 'Internal-style messages to trades; no customer is contacted.' }],
  },
  {
    id: 'whatsapp-processing-triggers',
    name: 'What actually runs the WhatsApp queue',
    group: 'Staff & subcontractors',
    audience: 'Staff',
    trigger: 'Supabase pg_cron runs every minute (job "whatsapp-outbox"), plus when a WhatsApp webhook arrives, when someone opens the inbox, and when a notification button is pressed.',
    channels: ['WhatsApp'],
    wording: 'Not a message. This runs the chasers, smart replies, first messages, CRM reminders, review requests, sequences, booking jobs and portal document summaries described above.',
    timing: 'Every minute, around the clock. All of these jobs live behind /api/cron/whatsapp-outbox, authorised with CRON_SECRET.',
    offSwitch: 'Unschedule or deactivate the pg_cron job "whatsapp-outbox" in Supabase (stops everything automatic at once). Nothing in vercel.json runs it.',
    respectsOptOut: 'n/a',
    files: ['src/app/api/cron/whatsapp-outbox/route.ts', 'supabase/whatsapp.sql', 'src/lib/whatsapp/inbox.ts'],
    loggedAs: 'cron.job_run_details in Supabase (only shows the request was fired, not that the app did its work).',
    risks: [
      { level: 'medium', note: 'If this one job stops, every reminder, chaser and review request stops silently; there is no alert, and "succeeded" in Supabase only means the web request was sent.' },
      { level: 'low', note: 'If the server dies after claiming a queued message, that message stays stuck and is never retried or reported.' },
    ],
  },
];
