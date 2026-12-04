# Calls: Rinkel → AssemblyAI → Claude → CRM

Every recorded Rinkel call goes onto the right customer's timeline with the recording, a transcript
and an AI summary. Code: `src/lib/calls/`, routes under `src/app/api/{webhooks,cron,crm}/…calls…`,
schema `supabase/calls.sql`, UI `src/app/admin/crm/calls/` and the record timeline.

## Flow

1. Rinkel sends call webhooks to `/api/webhooks/rinkel/<RINKEL_WEBHOOK_SECRET>?event=…` (IP allowlist
   + secret). We store the raw event, reply 200 at once and never trust its contents.
2. The worker (`/api/cron/calls`, every minute) re-fetches the call record from the Rinkel API, matches
   the number (E.164) to a customer, supplier or staff member, downloads the recording into the
   private `call-recordings` bucket (mono MP3 plus waveform peaks).
3. AssemblyAI (EU endpoint) transcribes it with speaker labels and calls back
   `/api/webhooks/assemblyai/<call id>` (secret header). The transcript is copied in and deleted at
   AssemblyAI.
4. Claude (`CALL_ANALYSIS_MODEL`, prompt `src/content/calls/analysis-prompt.md`) writes the structured
   summary and picks the job.
5. Link: one timeline entry per call, tasks from our follow-ups (`source_key rinkel:<call>:<n>`),
   notifications for promises and risks, unmatched calls to admins.

Statuses: received → fetched → transcribing → transcribed → analysed → linked (or failed / skipped).
Failures retry with backoff 6 times, then show Retry to admins. Reconciliation every 15 minutes picks up
calls whose webhook never came.

## Environment variables (Vercel)

| Name | What | Status |
| --- | --- | --- |
| `RINKEL_API_KEY` | Rinkel API key (full admin access: server only) | **to add** |
| `RINKEL_WEBHOOK_SECRET` | secret path segment of the webhook URL | set |
| `ASSEMBLYAI_API_KEY` | AssemblyAI key | **to add** |
| `ASSEMBLYAI_WEBHOOK_SECRET` | header AssemblyAI sends back | set |
| `ANTHROPIC_API_KEY` | already used by the CRM | set |
| `CALL_ANALYSIS_MODEL` | optional, default `claude-sonnet-5-5` | optional |
| `CALLS_PUBLIC_URL` | optional, default `NEXT_PUBLIC_SITE_URL` | optional |
| `RINKEL_WEBHOOK_IP_CHECK` | `off` only if a proxy hides Rinkel's IPs | optional |

## After deploying

1. Add `RINKEL_API_KEY` and `ASSEMBLYAI_API_KEY` in Vercel, redeploy.
2. Subscribe the webhooks: `CRON_SECRET=… node scripts/calls.mjs webhooks`.
3. Schedule the two pg_cron jobs at the bottom of `supabase/calls.sql`.
4. Test one real call: `CRON_SECRET=… node scripts/calls.mjs process <Rinkel call id>`.
5. Optional backfill: `node scripts/calls.mjs backfill 30`.
6. Fill in each person's mobile in their profile (`profiles.phone`) so calls between staff are skipped.
7. Set the workmanship warranty term in CRM › Settings › Handover (recordings of installed jobs are
   kept for that long; others for `audioMonthsUnlinked`, default 24 months).

## In My Rinkel

- Recording must be on for the numbers and users you want analysed (Expert plan).
- Users' Rinkel email should match their Heliaxis login email, so calls are credited to the right person.

## Legal: for you to decide (not decided here)

- **Call-recording disclosure**: callers should be told calls are recorded and why (e.g. a message on
  the inbound number, and a line in the privacy notice). Outbound calls need the same.
- **Processors / DPAs**: Rinkel, AssemblyAI (EU region) and Anthropic process call audio or text. Check
  each has a DPA in place and is listed in the privacy notice; AssemblyAI and Anthropic transfers may
  need the UK IDTA/addendum.
- **Retention**: recordings follow the warranty term for installed jobs. Confirm that is justified and
  documented. Erasure requests: deleting a customer erases their calls; admins can also erase by number
  (`POST /api/crm/calls/erase`).
- Transcripts and audio URLs are never written to application logs; every listen and download is
  recorded in `call_audit`.

## Not verified

- That `assemblyai-stt-3-7` is served on the EU endpoint (falls back with an error you'd see as a failed
  transcription step; set `ASSEMBLYAI_MODEL` if needed).
- The price of the speaker-label add-on (cost logging assumes $0.21/hour).
- Whether heliaxis.co.uk sits behind a proxy that changes the source IP Rinkel's webhooks arrive from.
