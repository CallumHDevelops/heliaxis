-- Database tests for Part A (supabase/project-refs.sql and project-refs-migrate.sql).
-- Run against a throwaway Postgres, never the live database:   tests/db/run-project-refs.sh
-- Stubs only the tables and columns the two files touch.
\set ON_ERROR_STOP on
do $$ declare r text; begin foreach r in array array['service_role','anon','authenticated'] loop if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if; end loop; end $$;
create table enquiries (id uuid primary key default gen_random_uuid(), customer_ref text unique not null, name text, last_job_no int not null default 0);
create table crm_projects (
  id uuid primary key default gen_random_uuid(), enquiry_id uuid not null references enquiries(id),
  stage text not null default 'lead', products text[] not null default '{}', project_ref text unique, job_no int,
  project_started_at timestamptz, accepted_at timestamptz);
do $$ declare t text; begin
  foreach t in array array['crm_quotes','crm_documents','crm_emails','diary_entries','crm_activities','whatsapp_messages','crm_lead_origins','tasks','subcontractor_assignments']
  loop execute format('create table %I (id serial primary key, project_id uuid)', t); end loop;
end $$;

-- State as it is today: every row has a ref (the customer ref), jobs included.
insert into enquiries (customer_ref, name) select 'HX-' || lpad(n::text, 4, '0'), 'Customer ' || n from generate_series(100, 130) n;
insert into crm_projects (enquiry_id, stage, project_ref, job_no, products, project_started_at, accepted_at)
select e.id,
  case e.customer_ref when 'HX-0113' then 'handover' when 'HX-0114' then 'installing' when 'HX-0126' then 'ready' else (array['lead','contacted','quote_sent','lost'])[1 + (substr(e.customer_ref,5)::int % 4)] end,
  e.customer_ref, 1,
  case e.customer_ref when 'HX-0113' then '{solar,battery}'::text[] when 'HX-0114' then '{solar,battery}' when 'HX-0126' then '{solar,battery,ev}' else '{}' end,
  case when e.customer_ref in ('HX-0113','HX-0114','HX-0126') then now() end, null
from enquiries e;
-- HX-0183 equivalent: won, accepted, products empty.
insert into enquiries (customer_ref, name) values ('HX-0183', 'Henry');
insert into crm_projects (enquiry_id, stage, project_ref, job_no, accepted_at, project_started_at)
  select id, 'won', 'HX-0183', 1, now(), now() from enquiries where customer_ref = 'HX-0183';
insert into crm_quotes (project_id) select id from crm_projects limit 3;

\i supabase/project-refs.sql
\i supabase/project-refs.sql

-- Dry run: runs, shows lists, saves nothing.
\i supabase/project-refs-migrate.sql
do $$ begin
  assert (select count(*) from crm_projects where project_ref = (select customer_ref from enquiries e where e.id = enquiry_id)) = 32, 'dry run must not change any ref';
  assert (select count(*) from crm_projects where kind = 'project') = 0, 'dry run must not change kinds';
end $$;

-- Safety: refuses to run if the jobs in the database are not the ones listed in the file.
update crm_projects set stage = 'won' where project_ref = 'HX-0100';
\! psql -q -f supabase/project-refs-migrate.sql "$PGDATABASE" 2>&1 | grep -q "not the ones listed in this file" && echo "refused a changed job list: ok" || (echo "MIGRATION DID NOT REFUSE"; exit 1)
update crm_projects set stage = 'lead' where project_ref = 'HX-0100';

-- Apply for real (the same file with its last line changed, as the instructions say).
\! sed 's/^rollback;.*$/commit;/' supabase/project-refs-migrate.sql > /tmp/project-refs-commit.sql
\o /dev/null
\i /tmp/project-refs-commit.sql
\o
do $$ begin
  assert (select count(*) from crm_projects where kind = 'project') = 4, 'four projects';
  assert (select count(*) from crm_projects where kind = 'lead' and project_ref is null) = 28, 'rest are leads without refs';
  assert (select project_ref from crm_projects where 'HX-0126' = any(legacy_refs)) = 'HX-0126PVBSEV', 'HX-0126PVBSEV';
  assert (select project_ref from crm_projects where 'HX-0183' = any(legacy_refs)) = 'HX-0183PVBS', 'HX-0183PVBS';
end $$;

-- A lead moves to Won with technologies: gets its ref in the fixed order, whatever order products are in.
update crm_projects set stage = 'won', products = '{ev,battery,solar}' where project_ref is null and kind = 'lead'
  and enquiry_id = (select id from enquiries where customer_ref = 'HX-0101');
do $$ begin
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0101') = 'HX-0101PVBSEV', 'fixed order PV BS EV';
end $$;

-- Heat pump + infrared in a different order; general electrics.
update crm_projects set stage = 'won', products = '{infrared,heatpump}' where enquiry_id = (select id from enquiries where customer_ref = 'HX-0102');
update crm_projects set stage = 'won', products = '{electrics}'       where enquiry_id = (select id from enquiries where customer_ref = 'HX-0103');
do $$ begin
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0102') = 'HX-0102HPIR', 'HP IR';
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0103') = 'HX-0103AC', 'AC';
end $$;

-- Won with no technology we can read: becomes a project, ref stays empty (the app asks), then fills when told.
update crm_projects set stage = 'won' where enquiry_id = (select id from enquiries where customer_ref = 'HX-0104');
do $$ begin
  assert (select kind from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0104') = 'project', 'project';
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0104') is null, 'no ref without a technology';
end $$;
update crm_projects set tech_codes = '{HP,PV}' where enquiry_id = (select id from enquiries where customer_ref = 'HX-0104');
do $$ begin
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0104') = 'HX-0104PVHP', 'ref after codes given';
end $$;

-- Repeat: a second PV job for the same customer is PV2, then PV3. (Second project row for HX-0105.)
insert into crm_projects (enquiry_id, stage, tech_codes) select id, 'won', '{PV}' from enquiries where customer_ref = 'HX-0105';
insert into crm_projects (enquiry_id, stage, tech_codes) select id, 'won', '{PV}' from enquiries where customer_ref = 'HX-0105';
insert into crm_projects (enquiry_id, stage, tech_codes) select id, 'won', '{PV}' from enquiries where customer_ref = 'HX-0105';
do $$ begin
  assert (select array_agg(project_ref order by project_ref) from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0105' and project_ref is not null) = array['HX-0105PV','HX-0105PV2','HX-0105PV3'], 'repeat numbers';
end $$;

-- A lead inserted new gets no ref and is a lead.
insert into crm_projects (enquiry_id) select id from enquiries where customer_ref = 'HX-0106';
do $$ begin
  assert (select count(*) from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0106' and project_ref is null and kind = 'lead') >= 1, 'new lead has no ref';
end $$;

-- Immutability: a technology added later changes the list, never the ref; the kind never goes back.
update crm_projects set products = '{solar,battery,heatpump}', tech_codes = '{PV,BS,HP}', project_ref = 'HX-9999X', stage = 'lost' where project_ref = 'HX-0101PVBSEV';
do $$ begin
  assert (select count(*) from crm_projects where project_ref = 'HX-0101PVBSEV' and kind = 'project' and tech_codes = '{PV,BS,HP}') = 1, 'ref and kind immutable, list updatable';
end $$;

-- A deleted project's ref is retired, never given out again.
delete from crm_projects where project_ref = 'HX-0103AC';
insert into crm_projects (enquiry_id, stage, tech_codes) select id, 'won', '{AC}' from enquiries where customer_ref = 'HX-0103';
do $$ begin
  assert (select project_ref from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0103') = 'HX-0103AC2', 'retired ref not reused';
end $$;

-- Two projects for one customer created at the same moment get different refs (the customer row is locked).
insert into enquiries (customer_ref, name) values ('HX-0200', 'Race');
\! for i in 1 2 3 4 5 6; do psql -q -v ON_ERROR_STOP=1 -c "insert into crm_projects (enquiry_id, stage, tech_codes) select id, 'won', '{PV,BS}' from enquiries where customer_ref = 'HX-0200'" "$PGDATABASE" & done; wait
do $$ begin
  assert (select count(distinct project_ref) from crm_projects p join enquiries e on e.id = p.enquiry_id where e.customer_ref = 'HX-0200') = 6, 'six concurrent projects, six refs';
end $$;

select 'ALL PROJECT-REF TESTS PASSED' as result;
