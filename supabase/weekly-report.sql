-- 70. Weekly payments report (M10): one row per week (Monday, London time), built by the Monday 07:00 cron or by "Run now".
--     Server only: RLS on, no policies. Money inside `payload` is integer pence. Safe to re-run. Run after qbo-data.sql.
--     `scheduled_at` is the claim the Monday cron takes (so two cron entries and retries deliver once per week);
--     "Run now" rebuilds `payload` but never touches `scheduled_at` or `emailed_at`.
create table if not exists public.weekly_reports (
  week_start    date primary key,                      -- the Monday the report is for (London day); unique per week
  built_at      timestamptz,
  built_by      uuid references public.profiles(id) on delete set null,   -- null = the scheduled run
  payload       jsonb,                                 -- WeeklyReport from src/lib/finance/weekly-report.ts
  summary       text,                                  -- the one-line summary Metis reads
  scheduled_at  timestamptz,                           -- when the scheduled run claimed this week
  notified_at   timestamptz,
  emailed_at    timestamptz,
  email_count   int not null default 0,
  last_error    text,
  created_at    timestamptz not null default now()
);
alter table public.weekly_reports add column if not exists built_by     uuid references public.profiles(id) on delete set null;
alter table public.weekly_reports add column if not exists summary      text;
alter table public.weekly_reports add column if not exists scheduled_at timestamptz;
alter table public.weekly_reports add column if not exists notified_at  timestamptz;
alter table public.weekly_reports add column if not exists email_count  int not null default 0;
alter table public.weekly_reports add column if not exists last_error   text;
alter table public.weekly_reports enable row level security;
revoke all on public.weekly_reports from anon, authenticated;
