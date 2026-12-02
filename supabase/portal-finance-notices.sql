-- 65. Portal notices per customer (invoices and receipts in the customer's portal, src/lib/invoices/publish.ts).
--     A pushed invoice and a payment receipt are published to the customer's own portal automatically. The "new document"
--     notice the portal already sends (portal-doc-notices.sql) goes only if this customer's notices are on. Default on.
--     Off: the document still appears in their portal, but its notice is marked covered and nothing is sent.
--     Run after customer-refs.sql. Safe to re-run. RLS on enquiries is unchanged (this adds a column only).

alter table public.enquiries add column if not exists portal_notices boolean not null default true;

comment on column public.enquiries.portal_notices is
  'Portal notices (email/text) for new invoices, receipts and other documents in this customer''s portal. Default on.';

notify pgrst, 'reload schema';
