-- 62. QuickBooks Online (M1): the one company connection, and the log of every call.
--     Server only: RLS is on and there are NO policies, so the browser can never read these.
--     Tokens are stored encrypted (AES-256-GCM, key QBO_TOKEN_KEY in Vercel); this file never sees a plain token.
--     Safe to re-run.

create table if not exists public.qbo_connection (
  id                   int primary key default 1 check (id = 1),    -- one company only
  realm_id             text,
  company_name         text,
  environment          text,                                        -- sandbox | production
  access_token_enc     text,
  refresh_token_enc    text,
  access_expires_at    timestamptz,
  refresh_expires_at   timestamptz,                                 -- hard limit (five years from issue)
  status               text not null default 'disconnected' check (status in ('connected', 'disconnected', 'error')),
  connected_by         uuid references public.profiles(id) on delete set null,
  connected_at         timestamptz,
  last_sync_at         timestamptz,
  last_error           text,
  company_check        jsonb,                                       -- country, VAT/tax, class tracking, first month of financial year
  company_check_at     timestamptz,
  refresh_lease_until  timestamptz,                                 -- who is refreshing right now (see qbo_claim_refresh)
  expiry_warned_at     timestamptz,                                 -- last "refresh token runs out soon" notice
  updated_at           timestamptz not null default now()
);
alter table public.qbo_connection enable row level security;
revoke all on public.qbo_connection from anon, authenticated;

insert into public.qbo_connection (id) values (1) on conflict (id) do nothing;

create table if not exists public.qbo_sync_log (
  id            bigserial primary key,
  at            timestamptz not null default now(),
  direction     text not null check (direction in ('auth', 'pull', 'push')),
  entity        text,
  local_id      text,
  qbo_id        text,
  request_id    text,
  intuit_tid    text,                                               -- quote this to Intuit support
  call_class    text check (call_class in ('Core', 'CorePlus', 'Auth')),
  status        text not null check (status in ('ok', 'error')),
  http_status   int,
  error         text,                                               -- a short message, never a token or a full payload
  payload_hash  text,
  actor         uuid
);
create index if not exists qbo_sync_log_at_idx on public.qbo_sync_log (at desc);
alter table public.qbo_sync_log enable row level security;
revoke all on public.qbo_sync_log from anon, authenticated;

-- Only one function may refresh the tokens at a time: Intuit rotates the refresh token, so a second refresh
-- with the old value would break the connection. A short lease on the row does what SELECT … FOR UPDATE would,
-- but survives the HTTP call to Intuit between the claim and the save. Returns true if this caller won.
create or replace function public.qbo_claim_refresh(p_lease_seconds int default 30) returns boolean
language plpgsql security definer set search_path = public as $$
declare got int;
begin
  update public.qbo_connection
     set refresh_lease_until = now() + make_interval(secs => p_lease_seconds)
   where id = 1 and status = 'connected'
     and (refresh_lease_until is null or refresh_lease_until < now());
  get diagnostics got = row_count;
  return got = 1;
end $$;

create or replace function public.qbo_release_refresh() returns void
language sql security definer set search_path = public as $$
  update public.qbo_connection set refresh_lease_until = null where id = 1;
$$;

do $$ declare f text; begin
  foreach f in array array['public.qbo_claim_refresh(int)', 'public.qbo_release_refresh()']
  loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
