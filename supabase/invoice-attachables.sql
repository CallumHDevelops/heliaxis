-- 66. The QuickBooks attachment of each invoice's official PDF (src/lib/invoices/publish.ts).
--     HAP attaches the invoice PDF to the QuickBooks invoice once per file. The Attachable's id and the sha256 of the file
--     attached are kept here, so publishing again never uploads the same file a second time, and a new version's PDF can
--     say which earlier attachment is still in QuickBooks. Run after invoices.sql. Safe to re-run.
--     crm_invoices already has RLS on and no access for anon/authenticated (invoices.sql); this adds columns only.

alter table public.crm_invoices add column if not exists qbo_attachable_id     text;
alter table public.crm_invoices add column if not exists qbo_attachable_sha256 text;

comment on column public.crm_invoices.qbo_attachable_id is
  'QuickBooks Attachable Id of the official PDF attached to this invoice (IncludeOnSend).';
comment on column public.crm_invoices.qbo_attachable_sha256 is
  'sha256 of the file attached as qbo_attachable_id: equals pdf_sha256 when QuickBooks holds the current PDF.';

alter table public.crm_invoices enable row level security;
revoke all on public.crm_invoices from anon, authenticated;

notify pgrst, 'reload schema';
