-- Metis payment chasers: mark the drafts written from finance data so only people with the Finance portal see them.
-- Re-runnable. Not applied automatically: run it once in the Supabase SQL editor (after assistant.sql).
alter table public.assistant_drafts add column if not exists purpose text;

alter table public.assistant_drafts drop constraint if exists assistant_drafts_purpose_check;
alter table public.assistant_drafts add constraint assistant_drafts_purpose_check check (purpose is null or purpose in ('finance_chaser'));

create index if not exists assistant_drafts_purpose_idx on public.assistant_drafts (purpose) where purpose is not null;

-- Server-only table: RLS on, no policies, nothing for the browser roles.
alter table public.assistant_drafts enable row level security;
revoke all on public.assistant_drafts from anon, authenticated;
