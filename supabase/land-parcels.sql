-- HM Land Registry INSPIRE Index Polygons for the solar estimator (applied to the Heliaxis project as migrations
-- land_parcels and land_parcels_loader). Loaded with scripts/land-registry/import_inspire.py.
create table if not exists public.land_parcels (
  inspire_id bigint primary key,
  council text not null,
  geom extensions.geometry(Polygon, 4326) not null,
  loaded_at timestamptz not null default now()
);
create index if not exists land_parcels_geom_idx on public.land_parcels using gist (geom);
create index if not exists land_parcels_council_idx on public.land_parcels (council);
alter table public.land_parcels enable row level security;

create or replace function public.parcel_at(lat double precision, lng double precision)
returns table (inspire_id bigint, council text, geojson text, area_m2 double precision)
language sql stable security definer set search_path = public, extensions as $$
  select p.inspire_id, p.council, extensions.st_asgeojson(p.geom, 7), extensions.st_area(p.geom::extensions.geography)
  from public.land_parcels p
  where extensions.st_contains(p.geom, extensions.st_setsrid(extensions.st_makepoint(lng, lat), 4326))
  order by extensions.st_area(p.geom::extensions.geography) asc
  limit 1;
$$;
revoke all on function public.parcel_at(double precision, double precision) from public, anon, authenticated;
grant execute on function public.parcel_at(double precision, double precision) to service_role;

create or replace function public.load_parcels(batch jsonb)
returns integer
language plpgsql security definer set search_path = public, extensions as $$
declare n integer;
begin
  with src as (
    select (r->>'id')::bigint as id, r->>'c' as council, extensions.st_linefromencodedpolyline(r->>'p', 6) as line
    from jsonb_array_elements(batch) r
  ), rings as (
    select id, council,
      case when extensions.st_isclosed(line) then line else extensions.st_addpoint(line, extensions.st_startpoint(line)) end as ring
    from src where extensions.st_npoints(line) >= 3
  ), polys as (
    select id, council, extensions.st_makepolygon(ring) as geom from rings where extensions.st_npoints(ring) >= 4
  )
  insert into public.land_parcels (inspire_id, council, geom)
  select id, council, geom from polys where extensions.st_isvalid(geom)
  on conflict (inspire_id) do update set council = excluded.council, geom = excluded.geom, loaded_at = now();
  get diagnostics n = row_count;
  return n;
end;
$$;
revoke all on function public.load_parcels(jsonb) from public, anon, authenticated;
grant execute on function public.load_parcels(jsonb) to service_role;
