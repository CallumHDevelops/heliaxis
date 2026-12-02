-- 64. Invoices out (M2–M5): HAP's invoices, the QuickBooks mappings, and the webhook queue.
--     Server only: RLS on, no policies. Money is integer pence. Safe to re-run. Run after qbo.sql and qbo-data.sql.
--     This file is the shared contract for the invoice builder, the QuickBooks push and the payments sync:
--     change a column here and in src/lib/invoices/types.ts together.

-- HAP's invoices. HAP is the source of truth until an invoice is pushed; after that QuickBooks is, and HAP never edits it there
-- (corrections are credit notes). `lines` uses InvoiceLine from src/lib/invoices/types.ts.
create table if not exists public.crm_invoices (
  id                uuid primary key default gen_random_uuid(),
  project_id        uuid not null references public.crm_projects(id) on delete restrict,
  quote_id          uuid references public.crm_quotes(id) on delete set null,
  kind              text not null check (kind in ('deposit', 'stage', 'final', 'credit_note')),
  status            text not null default 'draft' check (status in ('draft', 'pushed', 'sent', 'part_paid', 'paid', 'void')),
  title             text,
  stage_label       text,                                  -- e.g. "Stage 2: scaffold up" for stage invoices
  credit_for        uuid references public.crm_invoices(id) on delete set null,   -- the invoice a credit note corrects
  lines             jsonb not null default '[]'::jsonb,
  net_pence         bigint not null default 0,
  vat_pence         bigint not null default 0,
  gross_pence       bigint not null default 0,
  paid_pence        bigint not null default 0,
  issue_date        date,
  due_date          date,
  -- QuickBooks, once pushed
  qbo_invoice_id    text unique,
  qbo_doc_number    text,
  qbo_sync_token    text,
  qbo_total_pence   bigint,                                -- TotalAmt read back from QuickBooks
  qbo_tax_pence     bigint,                                -- TxnTaxDetail.TotalTax read back
  totals_mismatch   boolean not null default false,        -- QuickBooks and HAP differ by even 1p: check before sending
  push_request_id   text,                                  -- idempotency key sent as requestid (hap-inv-<id>-v<version>)
  version           int not null default 1,
  document_id       uuid references public.crm_documents(id) on delete set null,   -- the one official PDF
  pdf_sha256        text,
  warnings          jsonb not null default '[]'::jsonb,    -- builder warnings shown on review
  created_by        uuid references public.profiles(id) on delete set null,
  approved_by       uuid references public.profiles(id) on delete set null,
  pushed_by         uuid references public.profiles(id) on delete set null,
  pushed_at         timestamptz,
  sent_at           timestamptz,
  paid_at           timestamptz,
  voided_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index if not exists crm_invoices_project_idx on public.crm_invoices (project_id, created_at);
create index if not exists crm_invoices_status_idx on public.crm_invoices (status) where status not in ('paid', 'void');
alter table public.crm_invoices enable row level security;
revoke all on public.crm_invoices from anon, authenticated;

-- Payments: link each to its invoice and to the QuickBooks payment, so a payment read back from QuickBooks is never recorded twice.
alter table public.crm_payments add column if not exists invoice_id     uuid references public.crm_invoices(id) on delete set null;
alter table public.crm_payments add column if not exists qbo_payment_id text;
alter table public.crm_payments add column if not exists source         text not null default 'hap';
create unique index if not exists crm_payments_qbo_idx on public.crm_payments (qbo_payment_id, invoice_id) where qbo_payment_id is not null;
do $$ begin
  -- A deposit paid against a deposit invoice is a payment of its own kind. Widens the list; nothing that was allowed stops being allowed.
  if exists (select 1 from pg_constraint where conname = 'crm_payments_kind_check') then
    alter table public.crm_payments drop constraint crm_payments_kind_check;
  end if;
  alter table public.crm_payments add constraint crm_payments_kind_check check (kind in ('deposit', 'stage', 'final', 'other'));
  if exists (select 1 from pg_constraint where conname = 'crm_payments_source_check') then
    alter table public.crm_payments drop constraint crm_payments_source_check;
  end if;
  alter table public.crm_payments add constraint crm_payments_source_check check (source in ('hap', 'quickbooks'));
end $$;

-- What each HAP record is in QuickBooks. Unique on both sides, so a retry or a backfill can never make a second customer or project.
create table if not exists public.qbo_entity_map (
  local_type     text not null check (local_type in ('customer', 'project', 'invoice', 'payment', 'item', 'vendor', 'bill')),
  local_id       text not null,
  qbo_type       text not null,                            -- Customer, Invoice, Payment, Item, Vendor, Bill
  qbo_id         text not null,
  sync_token     text,
  last_pushed_at timestamptz,
  last_pulled_at timestamptz,
  created_at     timestamptz not null default now(),
  primary key (local_type, local_id),
  unique (qbo_type, qbo_id)
);
alter table public.qbo_entity_map enable row level security;
revoke all on public.qbo_entity_map from anon, authenticated;

-- HAP VAT rate → QuickBooks TaxCode. Set by an admin, never hardcoded. A rate with no row blocks the push.
create table if not exists public.qbo_tax_code_map (
  vat_rate        numeric primary key,                     -- 0, 5, 20
  qbo_tax_code_id text not null,
  qbo_tax_code_name text,
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);
-- HAP line category → QuickBooks Item (and so its income account). 'default' is used for lines with no category.
create table if not exists public.qbo_item_map (
  category        text primary key,                        -- default, panels, inverter, battery, labour, scaffolding, deposit, …
  qbo_item_id     text not null,
  qbo_item_name   text,
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);
-- Technology code → QuickBooks Class (one Class per technology, plus Overheads), set per line on invoices and bills.
create table if not exists public.qbo_class_map (
  tech_code       text primary key,                        -- PV, BS, EV, AC, HP, IR, OH
  qbo_class_id    text not null,
  qbo_class_name  text,
  updated_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);
alter table public.qbo_tax_code_map enable row level security;
alter table public.qbo_item_map enable row level security;
alter table public.qbo_class_map enable row level security;
revoke all on public.qbo_tax_code_map, public.qbo_item_map, public.qbo_class_map from anon, authenticated;

-- Webhook events (CloudEvents), verified and stored, then processed in the background. Unique on the event id: duplicates are ignored.
create table if not exists public.qbo_webhook_events (
  id            bigserial primary key,
  event_id      text not null unique,
  event_type    text not null,                             -- e.g. qbo.payment.created.v1
  entity        text,                                      -- Payment, Invoice, Customer …
  qbo_id        text,
  realm_id      text,
  occurred_at   timestamptz,
  received_at   timestamptz not null default now(),
  processed_at  timestamptz,
  attempts      int not null default 0,
  error         text,
  payload       jsonb not null
);
create index if not exists qbo_webhook_events_todo_idx on public.qbo_webhook_events (received_at) where processed_at is null;
alter table public.qbo_webhook_events enable row level security;
revoke all on public.qbo_webhook_events from anon, authenticated;
