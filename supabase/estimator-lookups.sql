-- Every address run through the solar estimator (heliaxis.co.uk/solar-estimator), whether or not the visitor went on to ask
-- for a quote: the list behind the follow-up letters. Run once in Supabase → SQL Editor. Safe to run again.
--   address_key   the address in lower case with the postcode, so a second look at the same house updates its row
--   lookups       how many times it was looked up; first_at / last_at when
--   roof          what the lookup found: { found, maxPanels, planes, bearing, pitch, storeys, kwhPerKwp, reason }
--   enquiry_id    set when the same address asks for a quote (estimator_quotes), so letters can leave those out
--   opted_out     never write to this address again (set from the admin list); letter_sent_at the last letter
create table if not exists public.estimator_lookups (
  id             uuid primary key default gen_random_uuid(),
  address_key    text not null unique,
  address        text not null,
  postcode       text not null,
  lat            double precision,
  lng            double precision,
  found          boolean not null default false,
  roof           jsonb not null default '{}'::jsonb,
  lookups        integer not null default 1,
  first_at       timestamptz not null default now(),
  last_at        timestamptz not null default now(),
  enquiry_id     uuid references public.enquiries(id) on delete set null,
  opted_out      boolean not null default false,
  opted_out_at   timestamptz,
  letter_sent_at timestamptz,
  notes          text
);
create index if not exists estimator_lookups_last_idx on public.estimator_lookups (last_at desc);
create index if not exists estimator_lookups_postcode_idx on public.estimator_lookups (postcode);
alter table public.estimator_lookups enable row level security;
-- No policies: only the server (service role) reads and writes it.
