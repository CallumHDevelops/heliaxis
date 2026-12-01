-- 60. Part A (M0): customers and leads vs projects, and project references built from technology codes.
--     HX-0198 is the CUSTOMER. A lead has no project reference. A project (a won job) is
--     HX-0198 + the codes for every technology in it, in a fixed order: HX-0198PV, HX-0198PVBS, HX-0198PVBSEV.
--     Run after customer-refs.sql. Safe to re-run. This file changes structure only (no existing row is
--     touched): the data move is supabase/project-refs-migrate.sql, run separately after approval.
--
--     Design: crm_projects stays the pipeline table (quotes, surveys, diary, mail, WhatsApp, portal,
--     calendar and RAMS all hang off project_id). A row is a LEAD until it reaches a project stage
--     (Won onwards, PROJECT_STAGES in src/lib/crm/stages.ts), then it becomes a PROJECT and gets its ref.

-- 1. Technology codes: settings, not hardcoded. `sort` is the fixed order the codes are joined in.
create table if not exists public.hx_tech_codes (
  code        text primary key check (code ~ '^[A-Z]{2,4}$'),
  label       text not null,
  sort        int  not null unique,
  product_key text,                      -- the crm_projects.products value that means this technology
  active      boolean not null default true
);
alter table public.hx_tech_codes enable row level security;   -- server only: no policies

insert into public.hx_tech_codes (code, label, sort, product_key) values
  ('PV', 'Solar PV',                1, 'solar'),
  ('BS', 'Battery storage',         2, 'battery'),
  ('EV', 'EV charger',              3, 'ev'),
  ('AC', 'General electrics',       4, 'electrics'),
  ('HP', 'Heat pump',               5, 'heatpump'),
  ('IR', 'Infrared heating',        6, 'infrared')
on conflict (code) do nothing;

-- 2. Columns on crm_projects.
alter table public.crm_projects add column if not exists kind        text   not null default 'lead';
alter table public.crm_projects add column if not exists legacy_refs text[] not null default '{}';   -- old refs, still searched
alter table public.crm_projects add column if not exists tech_codes  text[] not null default '{}';   -- PV, BS … (the ref never changes; this list can)
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'crm_projects_kind_chk') then
    alter table public.crm_projects add constraint crm_projects_kind_chk check (kind in ('lead', 'project'));
  end if;
end $$;
create index if not exists crm_projects_kind_idx   on public.crm_projects (kind);
create index if not exists crm_projects_legacy_idx on public.crm_projects using gin (legacy_refs);
-- project_ref is already unique (crm-v3.sql).

-- 3. References are never reused, even after a project is deleted or cancelled.
create table if not exists public.hx_retired_refs (
  ref        text primary key,
  retired_at timestamptz not null default now(),
  reason     text
);
alter table public.hx_retired_refs enable row level security;

-- 4. Codes for a products list (solar → PV …), in the fixed order.
create or replace function public.hx_codes_from_products(p_products text[]) returns text[]
language sql stable set search_path = public as $$
  select coalesce(array_agg(code order by sort), '{}')
    from public.hx_tech_codes where active and product_key = any(coalesce(p_products, '{}'));
$$;

-- 5. The next free reference for a customer + codes: HX-0198PVBS, then HX-0198PVBS2, HX-0198PVBS3 …
--    Locks the customer's row, so two projects created at once for one customer queue up and never
--    take the same number. Call it inside the transaction that saves the project.
create or replace function public.hx_next_project_ref(p_enquiry uuid, p_codes text[]) returns text
language plpgsql security definer set search_path = public as $$
declare c text; joined text; cand text; n int := 1;
begin
  select customer_ref into c from public.enquiries where id = p_enquiry for update;
  if c is null then return null; end if;
  select string_agg(code, '' order by sort) into joined from public.hx_tech_codes where code = any(coalesce(p_codes, '{}'));
  if joined is null then return null; end if;
  cand := c || joined;
  while exists (select 1 from public.crm_projects where project_ref = cand)
     or exists (select 1 from public.hx_retired_refs where ref = cand) loop
    n := n + 1;
    cand := c || joined || n::text;
  end loop;
  return cand;
end $$;

-- 6. The trigger. Replaces customer-refs.sql's, which gave EVERY row a ref on insert.
--    - A lead gets no reference.
--    - The moment a row is at a project stage (or has started), it becomes a project and takes its ref
--      from tech_codes, or from `products` if tech_codes is empty. If neither names a technology the ref
--      stays null and the app asks the person (it shows "needs technologies").
--    - Once issued, a ref and the project kind never change.
create or replace function public.crm_projects_ref() returns trigger
language plpgsql security definer set search_path = public as $$
declare codes text[]; ordered text[];
begin
  if tg_op = 'UPDATE' then
    if old.project_ref is not null then new.project_ref := old.project_ref; end if;
    if old.kind = 'project' then new.kind := 'project'; end if;
  end if;
  -- Keep this stage list in step with PROJECT_STAGES in src/lib/crm/stages.ts.
  if new.stage in ('won','design','ready','install_booked','installing','commissioning','handover','complete')
     or new.project_started_at is not null then
    new.kind := 'project';
  end if;
  if new.kind = 'project' and new.project_ref is null then
    codes := case when cardinality(new.tech_codes) > 0 then new.tech_codes else public.hx_codes_from_products(new.products) end;
    if cardinality(codes) > 0 then
      new.project_ref := public.hx_next_project_ref(new.enquiry_id, codes);
      select coalesce(array_agg(code order by sort), '{}') into ordered from public.hx_tech_codes where code = any(codes);
      new.tech_codes := ordered;
    end if;
  end if;
  return new;
end $$;
drop trigger if exists crm_projects_ref on public.crm_projects;
create trigger crm_projects_ref
  before insert or update of stage, project_started_at, tech_codes, products, project_ref, kind on public.crm_projects
  for each row execute function public.crm_projects_ref();

-- A deleted project's ref is retired, not freed.
create or replace function public.crm_projects_retire_ref() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if old.project_ref is not null then
    insert into public.hx_retired_refs (ref, reason) values (old.project_ref, 'project deleted') on conflict do nothing;
  end if;
  return old;
end $$;
drop trigger if exists crm_projects_retire_ref on public.crm_projects;
create trigger crm_projects_retire_ref after delete on public.crm_projects
  for each row execute function public.crm_projects_retire_ref();

do $$ declare f text; begin
  foreach f in array array['public.hx_codes_from_products(text[])', 'public.hx_next_project_ref(uuid,text[])', 'public.crm_projects_ref()', 'public.crm_projects_retire_ref()']
  loop
    execute 'revoke execute on function ' || f || ' from public, anon, authenticated';
    execute 'grant execute on function ' || f || ' to service_role';
  end loop;
end $$;
