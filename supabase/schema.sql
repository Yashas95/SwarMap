-- Run once in the project's SQL editor. Enable anonymous sign-ins in Authentication.
begin;
create table public.sw_addresses (
  owner_id uuid not null references auth.users(id) on delete cascade,
  address_id text not null check (address_id ~ '^SW-[0-9]{4}-[0-9]{4}$'),
  route jsonb not null check (
    jsonb_typeof(route->'nodes') = 'array' and jsonb_typeof(route->'edges') = 'array'
    and jsonb_typeof(route->'steps') = 'array' and octet_length(route::text) <= 60000
  ),
  share_hash text unique,
  created_at timestamptz not null default now(),
  primary key(owner_id,address_id)
);
create table public.sw_landmark_observations (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  name text not null check(length(name) between 1 and 160),
  latitude double precision not null check(latitude between -90 and 90),
  longitude double precision not null check(longitude between -180 and 180),
  accuracy_m double precision not null check(accuracy_m between 0 and 100),
  verification text not null default 'gps-observed' check(verification='gps-observed'),
  consent boolean not null check(consent),
  created_at timestamptz not null default now()
);
alter table public.sw_addresses enable row level security;
alter table public.sw_landmark_observations enable row level security;
create policy own_addresses on public.sw_addresses for all to authenticated
  using(owner_id = (select auth.uid())) with check(owner_id = (select auth.uid()));
create policy own_observations on public.sw_landmark_observations for all to authenticated
  using(owner_id = (select auth.uid())) with check(owner_id = (select auth.uid()));
revoke all on public.sw_addresses,public.sw_landmark_observations from public,anon,authenticated;
grant select,insert,update,delete on public.sw_addresses to authenticated;
grant select,insert on public.sw_landmark_observations to authenticated;

-- Queryable graph projections inherit the owner's row-level permissions.
create view public.sw_nodes with(security_invoker=true) as
select a.owner_id,a.address_id,n->>'id' as node_id,n->>'name' as landmark,
  n->>'kind' as kind,(n->>'confidence')::numeric as extraction_confidence,
  n->>'verification' as verification,(n->>'lat')::numeric as latitude,
  (n->>'lng')::numeric as longitude,(n->>'accuracy')::numeric as accuracy_m
from public.sw_addresses a cross join lateral jsonb_array_elements(a.route->'nodes') n;
create view public.sw_edges with(security_invoker=true) as
select a.owner_id,a.address_id,e->>'from' as source_node,e->>'to' as destination_node,
  e->>'instruction' as instruction,e->>'distance' as reported_distance,
  e->>'turn' as reported_turn,e->>'spatial' as spatial_relationship
from public.sw_addresses a cross join lateral jsonb_array_elements(a.route->'edges') e;
revoke all on public.sw_nodes,public.sw_edges from public,anon,authenticated;
grant select on public.sw_nodes,public.sw_edges to authenticated;

create function public.sw_save(p_id text,p_route jsonb) returns void language sql
set search_path='' as $$
  insert into public.sw_addresses(owner_id,address_id,route) values(auth.uid(),p_id,p_route);
$$;
create function public.sw_share(p_id text,p_token text) returns void language plpgsql
set search_path='' as $$
begin
  if p_token is null or p_token !~ '^c-[a-f0-9]{48}$' then raise exception 'Invalid token'; end if;
  update public.sw_addresses set share_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex')
    where owner_id=auth.uid() and address_id=p_id;
  if not found then raise exception 'Unknown private address'; end if;
end; $$;
create function public.sw_revoke(p_id text) returns void language sql
set search_path='' as $$
  update public.sw_addresses set share_hash=null where owner_id=auth.uid() and address_id=p_id;
$$;
create function public.sw_delete(p_id text) returns void language sql
set search_path='' as $$
  delete from public.sw_addresses where owner_id=auth.uid() and address_id=p_id;
$$;
create function public.sw_contribute(p_observation jsonb) returns void language sql
set search_path='' as $$
  insert into public.sw_landmark_observations(owner_id,name,latitude,longitude,accuracy_m,consent)
  values(auth.uid(),p_observation->>'name',(p_observation->>'lat')::float8,
    (p_observation->>'lng')::float8,(p_observation->>'accuracy')::float8,(p_observation->>'consent')::boolean);
$$;
-- The only anonymous read surface is an exact bearer-token lookup.
create function public.sw_open(p_token text) returns jsonb stable security definer language sql
set search_path='' as $$
  select jsonb_build_object('lang',route->'lang','stage','confirmed','demo',route->'demo',
    'nodes',route->'nodes','edges',route->'edges','steps',route->'steps',
    'prompt','','transcript','[]'::jsonb)
  from public.sw_addresses where p_token ~ '^c-[a-f0-9]{48}$'
    and share_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex');
$$;
revoke all on function public.sw_open(text),public.sw_save(text,jsonb),public.sw_share(text,text),
  public.sw_revoke(text),public.sw_delete(text),public.sw_contribute(jsonb) from public,anon,authenticated;
grant execute on function public.sw_save(text,jsonb),public.sw_share(text,text),
  public.sw_revoke(text),public.sw_delete(text),public.sw_contribute(jsonb) to authenticated;
grant execute on function public.sw_open(text) to anon,authenticated;
commit;
