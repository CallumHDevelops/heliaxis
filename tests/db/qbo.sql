-- Database tests for supabase/qbo.sql: one connection row, one winner for the token-refresh lease.
-- Run with tests/db/run-qbo.sh against a throwaway Postgres.
\set ON_ERROR_STOP on
do $$ declare r text; begin foreach r in array array['service_role','anon','authenticated'] loop if not exists (select 1 from pg_roles where rolname = r) then execute format('create role %I', r); end if; end loop; end $$;
create table profiles (id uuid primary key default gen_random_uuid());
\i supabase/qbo.sql
\i supabase/qbo.sql

do $$ begin
  assert (select count(*) from qbo_connection) = 1, 'one row';
  begin insert into qbo_connection (id) values (2); assert false, 'a second company must be refused'; exception when check_violation then null; end;
  -- Not connected: nobody gets the lease (there is nothing to refresh).
  assert qbo_claim_refresh(30) = false, 'no lease while disconnected';
end $$;

update qbo_connection set status = 'connected' where id = 1;
do $$ begin
  assert qbo_claim_refresh(30) = true, 'first caller wins the lease';
  assert qbo_claim_refresh(30) = false, 'second caller is refused while the lease is held';
  perform qbo_release_refresh();
  assert qbo_claim_refresh(30) = true, 'free again after release';
  -- A crashed function: its lease runs out on its own.
  update qbo_connection set refresh_lease_until = now() - interval '1 second' where id = 1;
  assert qbo_claim_refresh(30) = true, 'an expired lease can be taken';
end $$;

-- Eight sessions at the same moment: exactly one wins.
update qbo_connection set refresh_lease_until = null where id = 1;
\! for i in 1 2 3 4 5 6 7 8; do psql -qtAX -c "select qbo_claim_refresh(30)" "$PGDATABASE" >> /tmp/qbo-claims.txt & done; wait
\! test "$(grep -c '^t$' /tmp/qbo-claims.txt)" = "1" && echo "exactly one of 8 won the lease: ok" || (echo "LEASE RACE FAILED"; exit 1)
\! rm -f /tmp/qbo-claims.txt

-- The browser roles can read nothing.
do $$ begin
  assert not has_table_privilege('anon', 'public.qbo_connection', 'select'), 'anon must not read tokens';
  assert not has_table_privilege('authenticated', 'public.qbo_connection', 'select'), 'users must not read tokens';
  assert not has_table_privilege('authenticated', 'public.qbo_sync_log', 'select'), 'users must not read the log';
  assert not has_function_privilege('anon', 'public.qbo_claim_refresh(int)', 'execute'), 'anon must not take the lease';
end $$;
select 'ALL QBO DB TESTS PASSED' as result;
