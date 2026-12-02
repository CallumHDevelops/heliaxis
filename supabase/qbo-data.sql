-- 63. QuickBooks data in HAP (dashboard D2): what has been synced from QuickBooks, report snapshots, finance settings.
--     Server only: RLS on, no policies. Nothing here is read live from QuickBooks on a page load.
--     Safe to re-run. Run after qbo.sql.

-- One table for every synced QuickBooks record (Invoice, Bill, Payment, BillPayment, CreditMemo, VendorCredit,
-- Customer, Vendor, Account). `doc` is QuickBooks' own JSON; the other columns are what the dashboard queries.
-- Money is integer pence (converted once, in src/lib/qbo/money.ts).
create table if not exists public.qbo_docs (
  entity        text not null,
  qbo_id        text not null,
  doc_number    text,
  txn_date      date,
  due_date      date,
  total_pence   bigint,
  balance_pence bigint,                       -- what is still open (invoices, bills, credit memos)
  tax_pence     bigint,
  party_id      text,                         -- customer or vendor id in QuickBooks
  party_name    text,
  active        boolean not null default true, -- false once QuickBooks reports it deleted or voided
  sync_token    text,
  doc           jsonb not null,
  fetched_at    timestamptz not null default now(),
  primary key (entity, qbo_id)
);
create index if not exists qbo_docs_entity_date_idx on public.qbo_docs (entity, txn_date desc);
create index if not exists qbo_docs_open_idx on public.qbo_docs (entity, due_date) where balance_pence > 0 and active;
create index if not exists qbo_docs_party_idx on public.qbo_docs (entity, party_id);
alter table public.qbo_docs enable row level security;
revoke all on public.qbo_docs from anon, authenticated;

-- Report results (ProfitAndLoss, BalanceSheet, AgedReceivables, AgedPayables), so the dashboard never calls QuickBooks to draw a page.
create table if not exists public.qbo_financial_snapshots (
  id          bigserial primary key,
  kind        text not null,                  -- pnl_monthly | pnl_by_class | balance_sheet | aged_receivables | aged_payables
  period_key  text not null default '',       -- e.g. 2026-09-01_2026-11-30, or '' for as-at reports
  payload     jsonb not null,
  fetched_at  timestamptz not null default now(),
  ok          boolean not null default true,
  error       text,
  calls       int not null default 1          -- CorePlus calls it cost
);
create index if not exists qbo_snapshots_idx on public.qbo_financial_snapshots (kind, period_key, fetched_at desc);
alter table public.qbo_financial_snapshots enable row level security;
revoke all on public.qbo_financial_snapshots from anon, authenticated;

alter table public.qbo_connection add column if not exists cdc_since timestamptz;     -- last change-data-capture checkpoint
alter table public.qbo_connection add column if not exists full_sync_at timestamptz;  -- last full load

-- Finance settings (financial year start, minimum balance, overrun threshold, win probabilities, recurring costs …) and who changed what.
create table if not exists public.fin_settings (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now(),
  updated_by  uuid references public.profiles(id) on delete set null
);
create table if not exists public.fin_settings_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  key         text not null,
  old_value   jsonb,
  new_value   jsonb,
  by_user     uuid references public.profiles(id) on delete set null
);
alter table public.fin_settings enable row level security;
alter table public.fin_settings_log enable row level security;
revoke all on public.fin_settings, public.fin_settings_log from anon, authenticated;

-- Log every settings change (who, when, old → new).
create or replace function public.fin_settings_audit() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.fin_settings_log (key, old_value, new_value, by_user)
  values (new.key, case when tg_op = 'UPDATE' then old.value end, new.value, new.updated_by);
  return new;
end $$;
drop trigger if exists fin_settings_audit on public.fin_settings;
create trigger fin_settings_audit after insert or update on public.fin_settings
  for each row execute function public.fin_settings_audit();
