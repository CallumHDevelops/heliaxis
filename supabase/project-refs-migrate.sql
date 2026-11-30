-- 61. Part A (M0) data migration. Run AFTER supabase/project-refs.sql, and only after the dry run is approved.
--
--     DRY RUN BY DEFAULT: everything below runs in one transaction that ends in ROLLBACK, so you can
--     run it, read the before/after lists and the counts check, and nothing is saved.
--     To apply for real, change the last line from `rollback;` to `commit;`.
--
--     What it does (nothing is deleted):
--       - every crm_projects row that isn't a real job becomes kind = 'lead' and loses its project ref
--         (the old ref goes to legacy_refs so old emails, links and lead-origin data still find it)
--       - the real jobs become projects with refs built from their technologies
--     It refuses to run if the jobs in the database aren't exactly the ones listed in `jobs` below,
--     or if any count differs afterwards. Re-check that list before applying.

begin;

create temp table jobs (customer_ref text primary key, codes text[] not null, products text[]) on commit drop;
insert into jobs values
  ('HX-0113', '{PV,BS}',    null),                         -- handover
  ('HX-0114', '{PV,BS}',    null),                         -- installing
  ('HX-0126', '{PV,BS,EV}', null),                         -- ready (looks like a test job: £20 quote, £1 deposit)
  ('HX-0183', '{PV,BS}',    '{solar,battery}'),            -- won; products were empty
  ('HX-0206', '{PV,BS,HP}', null);                         -- handover (added to the CRM after the installation was complete)

-- Counts before.
create temp table counts (tbl text primary key, before_n bigint, after_n bigint) on commit drop;
do $$ declare t text; begin
  foreach t in array array['enquiries','crm_projects','crm_quotes','crm_documents','crm_emails','diary_entries',
                           'crm_activities','whatsapp_messages','crm_lead_origins','tasks','subcontractor_assignments'] loop
    execute format('insert into counts (tbl, before_n) select %L, count(*) from public.%I', t, t);
  end loop;
end $$;

-- Which rows are real jobs now: at a project stage, started, or accepted.
create temp table now_jobs on commit drop as
  select p.id, e.customer_ref
    from public.crm_projects p join public.enquiries e on e.id = p.enquiry_id
   where p.stage in ('won','design','ready','install_booked','installing','commissioning','handover','complete')
      or p.project_started_at is not null or p.accepted_at is not null;

do $$ begin
  if (select count(*) from now_jobs) <> (select count(*) from jobs)
     or exists (select 1 from now_jobs n where n.customer_ref not in (select customer_ref from jobs)) then
    raise exception 'The real jobs in the database are not the ones listed in this file. Database has: %. File has: %.',
      (select string_agg(customer_ref, ', ' order by customer_ref) from now_jobs),
      (select string_agg(customer_ref, ', ' order by customer_ref) from jobs);
  end if;
end $$;

-- Before: the full list.
select 'BEFORE' as when_, e.customer_ref, e.name, p.stage, p.project_ref as ref, p.products
  from public.crm_projects p join public.enquiries e on e.id = p.enquiry_id
 where p.id in (select id from now_jobs) order by 2;
select 'BEFORE (leads)' as when_, p.stage, count(*) as rows_, count(p.project_ref) as with_ref
  from public.crm_projects p where p.id not in (select id from now_jobs) group by p.stage order by 2;

-- Our own ref logic must not run while we rewrite refs.
alter table public.crm_projects disable trigger crm_projects_ref;

-- 1. Leads: no project reference. The old one is kept, searchable.
update public.crm_projects p
   set legacy_refs = case when p.project_ref is not null and not (p.project_ref = any(p.legacy_refs)) then array_append(p.legacy_refs, p.project_ref) else p.legacy_refs end,
       project_ref = null,
       job_no      = null,
       kind        = 'lead'
 where p.id not in (select id from now_jobs);

-- 2. Jobs: a new ref from their technologies. Done one at a time through the same function the app uses.
do $$ declare r record; newref text; begin
  for r in select p.id, p.enquiry_id, p.project_ref, j.codes, j.products
             from public.crm_projects p
             join now_jobs n on n.id = p.id
             join jobs j on j.customer_ref = n.customer_ref
            order by n.customer_ref loop
    newref := public.hx_next_project_ref(r.enquiry_id, r.codes);
    update public.crm_projects
       set legacy_refs = case when r.project_ref is not null and r.project_ref <> newref and not (r.project_ref = any(legacy_refs)) then array_append(legacy_refs, r.project_ref) else legacy_refs end,
           project_ref = newref,
           tech_codes  = (select array_agg(code order by sort) from public.hx_tech_codes where code = any(r.codes)),
           products    = case when cardinality(coalesce(products, '{}')) = 0 and r.products is not null then r.products else products end,
           kind        = 'project'
     where id = r.id;
  end loop;
end $$;

alter table public.crm_projects enable trigger crm_projects_ref;

-- Counts after, and the checks.
do $$ declare t text; begin
  for t in select tbl from counts loop
    execute format('update counts set after_n = (select count(*) from public.%I) where tbl = %L', t, t);
  end loop;
  if exists (select 1 from counts where before_n <> after_n) then
    raise exception 'Counts changed: %', (select string_agg(tbl || ' ' || before_n || ' -> ' || after_n, '; ') from counts where before_n <> after_n);
  end if;
  if (select count(*) from public.crm_projects where kind = 'project') <> (select count(*) from jobs) then
    raise exception 'Wrong number of projects';
  end if;
  if exists (select 1 from public.crm_projects where kind = 'lead' and project_ref is not null) then
    raise exception 'A lead still has a project reference';
  end if;
  if exists (select 1 from public.crm_projects where kind = 'project' and (project_ref is null or project_ref !~ '^HX-[0-9]{4}[A-Z]+[0-9]*$')) then
    raise exception 'A project has a missing or malformed reference';
  end if;
end $$;

-- After: the full list and the counts check.
select 'AFTER' as when_, e.customer_ref, e.name, p.stage, p.project_ref as ref, p.legacy_refs, p.tech_codes, p.products
  from public.crm_projects p join public.enquiries e on e.id = p.enquiry_id
 where p.kind = 'project' order by 2;
select 'AFTER (leads)' as when_, p.stage, count(*) as rows_, count(p.project_ref) as with_ref
  from public.crm_projects p where p.kind = 'lead' group by p.stage order by 2;
select tbl, before_n, after_n, (before_n = after_n) as same from counts order by tbl;

rollback;   -- DRY RUN. Change to `commit;` to apply.
