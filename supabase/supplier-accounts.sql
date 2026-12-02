-- 66. Supplier and subcontractor accounts (M8): payment terms, credit limits, contacts with roles, bank details with a
--     two-admin, phone-checked change, statement checks and an account log. The live supplier report reads these with the
--     synced QuickBooks bills (qbo_docs) and HAP's purchase orders.
--     Server only: RLS on, no policies, nothing granted to anon/authenticated. Money is integer pence. Safe to re-run.
--     Run after purchase-orders.sql, subcontractors.sql, qbo-data.sql and invoices.sql.
--
--     One account table for both kinds of party: suppliers and subcontractors live in different tables with different shapes,
--     so `supplier_accounts` is a party row keyed by kind + id (exactly one of supplier_id / subcontractor_id). The account
--     fields, contacts, bank details and statement checks all hang off it, the suppliers and subcontractors tables are left as
--     they are, and its party_key ('supplier-<uuid>' / 'subcontractor-<uuid>') is the qbo_entity_map local_id for the
--     QuickBooks Vendor (local_type 'vendor') and the address of the supplier's page.

do $$ begin
  if to_regclass('public.suppliers') is null then raise exception 'Run purchase-orders.sql first, then this file.'; end if;
  if to_regclass('public.subcontractors') is null then raise exception 'Run subcontractors.sql first, then this file.'; end if;
end $$;

-- ── Payment terms: a list an admin manages ───────────────────────────────────────────────────────────────────────────────
-- kind: proforma (pay before dispatch) | on_delivery | days_from_invoice | days_end_of_month | custom (days + basis).
-- eom_rule says how "N days end of month" is read (src/lib/suppliers/terms.ts):
--   days_after_month_end (default): N days after the last day of the invoice month (30 EOM, 15 Jan → 2 Mar);
--   month_end_after: the last day of the month N/30 months after the invoice month (30 EOM, 15 Jan → 28 Feb).
create table if not exists public.supplier_terms (
  id            uuid primary key default gen_random_uuid(),
  name          text not null check (length(btrim(name)) between 1 and 60),
  kind          text not null check (kind in ('proforma', 'on_delivery', 'days_from_invoice', 'days_end_of_month', 'custom')),
  days          int check (days between 0 and 365),
  basis         text check (basis in ('invoice_date', 'month_end')),
  eom_rule      text not null default 'days_after_month_end' check (eom_rule in ('days_after_month_end', 'month_end_after')),
  active        boolean not null default true,
  position      int not null default 100,
  qbo_term_id   text,                                     -- the QuickBooks Term, once synced (only terms QuickBooks can hold exactly)
  qbo_synced_at timestamptz,
  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  constraint supplier_terms_days_chk check (
    (kind in ('proforma', 'on_delivery') and days is null and basis is null)
    or (kind in ('days_from_invoice', 'days_end_of_month') and days is not null and basis is null)
    or (kind = 'custom' and days is not null and basis is not null)
  ),
  constraint supplier_terms_eom_chk check (
    eom_rule = 'days_after_month_end'
    or not (kind = 'days_end_of_month' or basis = 'month_end')
    or (days > 0 and days % 30 = 0)
  )
);
create unique index if not exists supplier_terms_name_key on public.supplier_terms (lower(btrim(name)));

-- The common ones, added once (an admin can rename, hide or add to them).
insert into public.supplier_terms (name, kind, days, basis, position)
select v.name, v.kind, v.days, v.basis, v.position
  from (values
    ('Proforma (pay before dispatch)', 'proforma', null::int, null::text, 10),
    ('On delivery', 'on_delivery', null, null, 20),
    ('7 days', 'days_from_invoice', 7, null, 30),
    ('14 days', 'days_from_invoice', 14, null, 40),
    ('30 days', 'days_from_invoice', 30, null, 50),
    ('30 days end of month', 'days_end_of_month', 30, null, 60),
    ('60 days end of month', 'days_end_of_month', 60, null, 70)
  ) as v(name, kind, days, basis, position)
 where not exists (select 1 from public.supplier_terms t where lower(btrim(t.name)) = lower(v.name));

-- ── The account: one per supplier or subcontractor ───────────────────────────────────────────────────────────────────────
create table if not exists public.supplier_accounts (
  id                          uuid primary key default gen_random_uuid(),
  party_kind                  text not null check (party_kind in ('supplier', 'subcontractor')),
  supplier_id                 uuid unique references public.suppliers(id) on delete cascade,
  subcontractor_id            uuid unique references public.subcontractors(id) on delete cascade,
  party_key                   text generated always as (party_kind || '-' || coalesce(supplier_id, subcontractor_id)::text) stored,
  terms_id                    uuid references public.supplier_terms(id) on delete set null,
  credit_limit_pence          bigint check (credit_limit_pence >= 0),          -- null: no limit agreed
  account_status              text not null default 'open' check (account_status in ('open', 'on_stop', 'closed')),
  our_account_number          text check (length(our_account_number) <= 60),  -- our account number with them (suppliers: falls back to suppliers.account_number)
  early_payment_discount_pct  numeric(5,2) check (early_payment_discount_pct > 0 and early_payment_discount_pct < 100),
  early_payment_days          int check (early_payment_days between 0 and 120),
  statement_day               int check (statement_day between 1 and 31),     -- the day of the month they send statements
  statement_requests_on       boolean not null default false,                  -- the VFD may ask them for statements: off until switched on
  notes                       text,
  updated_by                  uuid references public.profiles(id) on delete set null,
  created_at                  timestamptz not null default now(),
  updated_at                  timestamptz not null default now(),
  constraint supplier_accounts_party_chk check (
    (party_kind = 'supplier' and supplier_id is not null and subcontractor_id is null)
    or (party_kind = 'subcontractor' and subcontractor_id is not null and supplier_id is null)
  ),
  constraint supplier_accounts_discount_chk check ((early_payment_discount_pct is null) = (early_payment_days is null))
);
create unique index if not exists supplier_accounts_party_key on public.supplier_accounts (party_key);

-- ── Contacts with roles (several per supplier). Only these stored addresses are ever emailed. ───────────────────────────
create table if not exists public.supplier_contacts (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.supplier_accounts(id) on delete cascade,
  name        text not null check (length(btrim(name)) between 1 and 120),
  email       text check (length(email) <= 200),
  phone       text check (length(phone) <= 40),
  roles       text[] not null default '{}' check (roles <@ array['accounts', 'sales', 'orders', 'deliveries']::text[]),
  notes       text check (length(notes) <= 500),
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index if not exists supplier_contacts_account_idx on public.supplier_contacts (account_id);

-- ── Bank details: held once, changed only by an approved request ────────────────────────────────────────────────────────
-- A request is made by one admin, a phone check is recorded (who, when, the number called), and a SECOND admin approves it.
-- Only then are the details copied into supplier_bank_details (by supplier_bank_approve). Never set from an email: `source`
-- has no email option, and the finance inbox only ever flags a difference.
create table if not exists public.supplier_bank_change_requests (
  id                   uuid primary key default gen_random_uuid(),
  account_id           uuid not null references public.supplier_accounts(id) on delete cascade,
  account_name         text not null check (length(btrim(account_name)) between 1 and 120),
  sort_code            text not null check (sort_code ~ '^[0-9]{6}$'),
  account_number       text not null check (account_number ~ '^[0-9]{8}$'),
  source               text not null default 'admin_entry' check (source in ('admin_entry', 'subcontractor_portal')),
  reason               text check (length(reason) <= 500),
  requested_by         uuid not null references public.profiles(id) on delete restrict,
  requested_at         timestamptz not null default now(),
  phone_checked_by     uuid references public.profiles(id) on delete restrict,
  phone_checked_at     timestamptz,
  phone_number_called  text check (length(phone_number_called) <= 40),
  phone_spoke_to       text check (length(phone_spoke_to) <= 120),
  phone_check_note     text check (length(phone_check_note) <= 500),
  status               text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  decided_by           uuid references public.profiles(id) on delete restrict,
  decided_at           timestamptz,
  decision_note        text check (length(decision_note) <= 500),
  constraint supplier_bank_req_phone_chk check (
    (phone_checked_at is null and phone_checked_by is null and phone_number_called is null)
    or (phone_checked_at is not null and phone_checked_by is not null and phone_number_called is not null and length(btrim(phone_number_called)) > 0)
  ),
  -- Approved only by a second admin, and only after the phone check.
  constraint supplier_bank_req_approved_chk check (
    status <> 'approved'
    or (decided_by is not null and decided_at is not null and decided_by <> requested_by and phone_checked_at is not null)
  )
);
create index if not exists supplier_bank_req_account_idx on public.supplier_bank_change_requests (account_id, requested_at desc);
-- One open request per account at a time.
create unique index if not exists supplier_bank_req_pending_key on public.supplier_bank_change_requests (account_id) where status = 'pending';

create table if not exists public.supplier_bank_details (
  account_id           uuid primary key references public.supplier_accounts(id) on delete cascade,
  account_name         text not null,
  sort_code            text not null check (sort_code ~ '^[0-9]{6}$'),
  account_number       text not null check (account_number ~ '^[0-9]{8}$'),
  request_id           uuid not null references public.supplier_bank_change_requests(id) on delete restrict,
  requested_by         uuid references public.profiles(id) on delete set null,
  approved_by          uuid references public.profiles(id) on delete set null,
  phone_checked_by     uuid references public.profiles(id) on delete set null,
  phone_checked_at     timestamptz,
  phone_number_called  text,
  effective_at         timestamptz not null default now()
);

-- The held details can only be what an approved request says, for that account: a direct write is refused.
create or replace function public.supplier_bank_details_guard() returns trigger
language plpgsql set search_path = public as $$
declare r public.supplier_bank_change_requests;
begin
  select * into r from public.supplier_bank_change_requests where id = new.request_id;
  if r.id is null or r.status <> 'approved' or r.account_id <> new.account_id
     or r.account_name <> new.account_name or r.sort_code <> new.sort_code or r.account_number <> new.account_number then
    raise exception 'Bank details change only through an approved, phone-checked request.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists supplier_bank_details_guard on public.supplier_bank_details;
create trigger supplier_bank_details_guard before insert or update on public.supplier_bank_details
  for each row execute function public.supplier_bank_details_guard();

-- A decided request is final: it can't be edited back to pending or have its details changed.
create or replace function public.supplier_bank_req_guard() returns trigger
language plpgsql set search_path = public as $$
begin
  if old.status <> 'pending' then
    raise exception 'This bank details request has already been decided.' using errcode = 'P0001';
  end if;
  if new.account_id <> old.account_id or new.account_name <> old.account_name or new.sort_code <> old.sort_code
     or new.account_number <> old.account_number or new.requested_by <> old.requested_by then
    raise exception 'A bank details request cannot be edited; cancel it and make a new one.' using errcode = 'P0001';
  end if;
  return new;
end $$;
drop trigger if exists supplier_bank_req_guard on public.supplier_bank_change_requests;
create trigger supplier_bank_req_guard before update on public.supplier_bank_change_requests
  for each row execute function public.supplier_bank_req_guard();

-- Approve a request: the approver must be an admin and not the requester, and the phone check must be recorded.
-- Locks the request, marks it approved and copies the details in, in one transaction.
create or replace function public.supplier_bank_approve(p_request uuid, p_by uuid, p_note text default null) returns void
language plpgsql security definer set search_path = public as $$
declare r public.supplier_bank_change_requests;
begin
  select * into r from public.supplier_bank_change_requests where id = p_request for update;
  if r.id is null then raise exception 'Request not found.' using errcode = 'P0002'; end if;
  if r.status <> 'pending' then raise exception 'This request has already been decided.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.profiles where id = p_by and role = 'admin' and status = 'approved') then
    raise exception 'Only an admin can approve bank details.' using errcode = 'P0001';
  end if;
  if r.requested_by = p_by then raise exception 'A second admin must approve: you made this request.' using errcode = 'P0001'; end if;
  if r.phone_checked_at is null then raise exception 'Record the phone check before approving.' using errcode = 'P0001'; end if;

  update public.supplier_bank_change_requests
     set status = 'approved', decided_by = p_by, decided_at = now(), decision_note = nullif(btrim(coalesce(p_note, '')), '')
   where id = p_request;

  insert into public.supplier_bank_details (account_id, account_name, sort_code, account_number, request_id, requested_by, approved_by,
                                            phone_checked_by, phone_checked_at, phone_number_called, effective_at)
  values (r.account_id, r.account_name, r.sort_code, r.account_number, r.id, r.requested_by, p_by,
          r.phone_checked_by, r.phone_checked_at, r.phone_number_called, now())
  on conflict (account_id) do update
     set account_name = excluded.account_name, sort_code = excluded.sort_code, account_number = excluded.account_number,
         request_id = excluded.request_id, requested_by = excluded.requested_by, approved_by = excluded.approved_by,
         phone_checked_by = excluded.phone_checked_by, phone_checked_at = excluded.phone_checked_at,
         phone_number_called = excluded.phone_number_called, effective_at = excluded.effective_at;
end $$;
revoke execute on function public.supplier_bank_approve(uuid, uuid, text) from public, anon, authenticated;
grant  execute on function public.supplier_bank_approve(uuid, uuid, text) to service_role;

-- ── Statement checks: the last statement received and whether it agreed with our ledger ────────────────────────────────
-- Written by the VFD's statement reconciliation (a later milestone); the supplier report reads the latest one.
create table if not exists public.supplier_statement_checks (
  id                   uuid primary key default gen_random_uuid(),
  account_id           uuid not null references public.supplier_accounts(id) on delete cascade,
  statement_date       date,
  received_at          timestamptz not null default now(),
  their_balance_pence  bigint,
  our_balance_pence    bigint,
  status               text not null check (status in ('agreed', 'differences')),
  differences          jsonb not null default '[]'::jsonb,
  created_at           timestamptz not null default now()
);
create index if not exists supplier_statement_checks_idx on public.supplier_statement_checks (account_id, received_at desc);

-- ── What changed on an account, by whom (bank numbers are never written here, only the last 4 digits) ────────────────────
create table if not exists public.supplier_account_events (
  id          bigserial primary key,
  account_id  uuid not null references public.supplier_accounts(id) on delete cascade,
  at          timestamptz not null default now(),
  by_user     uuid references public.profiles(id) on delete set null,
  action      text not null,
  detail      jsonb not null default '{}'::jsonb
);
create index if not exists supplier_account_events_idx on public.supplier_account_events (account_id, at desc);

-- ── Server only ──────────────────────────────────────────────────────────────────────────────────────────────────────────
alter table public.supplier_terms                 enable row level security;
alter table public.supplier_accounts              enable row level security;
alter table public.supplier_contacts              enable row level security;
alter table public.supplier_bank_change_requests  enable row level security;
alter table public.supplier_bank_details          enable row level security;
alter table public.supplier_statement_checks      enable row level security;
alter table public.supplier_account_events        enable row level security;
revoke all on public.supplier_terms, public.supplier_accounts, public.supplier_contacts, public.supplier_bank_change_requests,
              public.supplier_bank_details, public.supplier_statement_checks, public.supplier_account_events from anon, authenticated;
revoke all on sequence public.supplier_account_events_id_seq from anon, authenticated;

notify pgrst, 'reload schema';
