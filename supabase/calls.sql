-- Calls: Rinkel call recordings in the CRM, transcribed (AssemblyAI, EU) and analysed (Claude).
-- See docs/CALLS.md. Safe to run more than once.
--
-- Every table has row-level security on and no policies, like the rest of the CRM: the browser never
-- reads them directly; the API routes check the user (requirePortal('crm')) and use the service role.

-- One row per call on the network (Rinkel's callId). It is also the work queue: `status` says how far
-- the call has got, and the worker (/api/cron/calls) picks rows whose next_attempt_at has passed.
create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  rinkel_call_id text not null unique,          -- the network call id: our idempotency key
  rinkel_cdr_id text,                           -- the call detail record's own id (needed for notes)
  direction text check (direction in ('inbound', 'outbound')),
  kind text not null default 'call' check (kind in ('call', 'voicemail', 'missed')),
  cause text,                                   -- webhook cause: ANSWERED, UNANSWERED, VOICEMAIL, ...
  rinkel_status text,                           -- CDR status: ANSWERED, MISSED, VOICEMAIL
  missed_reason text,                           -- CDR missedReason: NO_ANSWER, BLOCKED, OUTSIDE_BUSINESS_HOURS
  external_e164 text,                           -- the other party, E.164; null when anonymous
  external_raw text,
  anonymous boolean not null default false,
  internal_number text,                         -- our Rinkel number
  internal_label text,
  rinkel_user_ids text[] not null default '{}', -- everyone who handled it, in order
  staff_ids uuid[] not null default '{}',       -- the same, mapped to profiles by email
  staff_id uuid references public.profiles(id) on delete set null, -- the first of them: the call's owner
  started_at timestamptz,
  duration_s integer,
  rinkel_recording_id text,
  rinkel_voicemail_id text,
  rinkel_insights jsonb,                        -- Rinkel's own AI: sentiment, topics, summary
  rinkel_note_id text,

  audio_path text,                              -- in the private call-recordings bucket
  audio_bytes integer,
  audio_ms integer,
  peaks jsonb,                                  -- waveform peaks (0..1), drawn without the audio
  audio_deleted_at timestamptz,                 -- retention removed the audio; the analysis stays

  status text not null default 'received'
    check (status in ('received', 'fetched', 'transcribing', 'transcribed', 'analysed', 'linked', 'failed', 'skipped')),
  error text,
  error_step text,
  attempts integer not null default 0,
  next_attempt_at timestamptz default now(),
  locked_until timestamptz,
  aai_transcript_id text,

  -- What it is linked to. match_locked: someone corrected it by hand, so re-running never moves it.
  enquiry_id uuid references public.enquiries(id) on delete set null,
  project_id uuid references public.crm_projects(id) on delete set null,
  contact_id uuid references public.crm_contacts(id) on delete set null,
  supplier jsonb,                               -- { table, id, name } when the number is a supplier/subcontractor
  internal boolean not null default false,      -- staff to staff: logged, never analysed
  match_method text,
  match_note text,
  match_locked boolean not null default false,
  needs_review boolean not null default false,  -- unmatched, or a job picked with low confidence
  activity_id uuid,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calls_queue_idx on public.calls (next_attempt_at) where status not in ('linked', 'failed', 'skipped');
create index if not exists calls_started_idx on public.calls (started_at desc);
create index if not exists calls_enquiry_idx on public.calls (enquiry_id);
create index if not exists calls_project_idx on public.calls (project_id);
create index if not exists calls_external_idx on public.calls (external_e164);
create index if not exists calls_review_idx on public.calls (needs_review) where needs_review;

create table if not exists public.call_transcripts (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.calls(id) on delete cascade,
  provider text not null,
  model text,
  language text,
  segments jsonb not null default '[]',         -- [{ speaker: 'staff'|'customer'|'unknown', label, start_ms, end_ms, text, confidence }]
  full_text text,
  speaker_map jsonb,                            -- { A: 'staff', B: 'customer' }
  speaker_confidence text,                      -- high | low
  audio_ms integer,
  created_at timestamptz not null default now()
);
create index if not exists call_transcripts_call_idx on public.call_transcripts (call_id, created_at desc);

create table if not exists public.call_analyses (
  id uuid primary key default gen_random_uuid(),
  call_id uuid not null references public.calls(id) on delete cascade,
  transcript_id uuid references public.call_transcripts(id) on delete set null,
  model text not null,
  prompt_version text not null,
  result jsonb not null,
  approved_updates jsonb not null default '[]', -- data_updates someone approved: [{ index, by, at }]
  created_at timestamptz not null default now()
);
create index if not exists call_analyses_call_idx on public.call_analyses (call_id, created_at desc);

create table if not exists public.rinkel_webhook_events (
  id bigint generated always as identity primary key,
  event text not null,
  rinkel_call_id text,
  payload jsonb not null,
  ip text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists rinkel_webhook_events_call_idx on public.rinkel_webhook_events (rinkel_call_id);

-- Who listened to, downloaded, retried, re-linked or deleted a call (UK GDPR audit).
create table if not exists public.call_audit (
  id bigint generated always as identity primary key,
  call_id uuid references public.calls(id) on delete set null,
  user_id uuid references public.profiles(id) on delete set null,
  action text not null,
  meta jsonb,
  at timestamptz not null default now()
);
create index if not exists call_audit_call_idx on public.call_audit (call_id, at desc);

-- Tasks made from a call (source_key rinkel:<callId>:<n> keeps re-runs from duplicating them).
alter table public.tasks add column if not exists call_id uuid references public.calls(id) on delete set null;
create index if not exists tasks_call_idx on public.tasks (call_id) where call_id is not null;
create unique index if not exists tasks_source_key_uidx on public.tasks (source_key) where source_key like 'rinkel:%';

alter table public.calls enable row level security;
alter table public.call_transcripts enable row level security;
alter table public.call_analyses enable row level security;
alter table public.rinkel_webhook_events enable row level security;
alter table public.call_audit enable row level security;

-- The recordings: private, read only through short-lived signed URLs made by the API.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('call-recordings', 'call-recordings', false, 104857600, array['audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/x-wav', 'audio/mp4'])
on conflict (id) do update set public = false;

-- The worker every minute and the reconciliation every 15 minutes, as the other jobs are called
-- (replace <CRON_SECRET>; run once):
-- select cron.schedule('heliaxis-calls', '* * * * *', $$ select net.http_get(
--   url := 'https://heliaxis.co.uk/api/cron/calls', headers := '{"Authorization":"Bearer <CRON_SECRET>"}'::jsonb, timeout_milliseconds := 60000) $$);
-- select cron.schedule('heliaxis-calls-reconcile', '*/15 * * * *', $$ select net.http_get(
--   url := 'https://heliaxis.co.uk/api/cron/calls?reconcile=1', headers := '{"Authorization":"Bearer <CRON_SECRET>"}'::jsonb, timeout_milliseconds := 60000) $$);

notify pgrst, 'reload schema';
