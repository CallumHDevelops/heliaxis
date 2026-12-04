-- Metis writes down what she is asked to do but cannot (log_gap): the to-do list for improving her.
create table if not exists public.metis_gaps (
  id uuid primary key default gen_random_uuid(),
  user_id uuid,
  user_name text,
  asked text not null,
  missing text not null,
  status text not null default 'open' check (status in ('open','fixed','wontfix')),
  fixed_note text,
  created_at timestamptz not null default now(),
  fixed_at timestamptz
);
alter table public.metis_gaps enable row level security;
create index if not exists metis_gaps_open on public.metis_gaps (status, created_at desc);
