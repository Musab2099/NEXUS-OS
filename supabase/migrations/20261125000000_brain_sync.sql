-- Single-user Brain sync. Only the /api/state server gateway may call these
-- objects with its service role. The browser never receives Supabase keys.
begin;

create sequence if not exists public.brain_events_seq;

create table if not exists public.brain_events (
  id uuid primary key,
  region text not null check (region in ('focus', 'body', 'people', 'create', 'habits')),
  note text not null default '' check (char_length(note) <= 500),
  weight int not null default 1 check (weight between 1 and 100),
  source text not null default 'manual' check (source in ('manual', 'import', 'module', 'api')),
  created_at timestamptz not null default now(),
  deleted_at timestamptz,
  seq bigint not null default nextval('public.brain_events_seq')
);
create index if not exists brain_events_seq_idx on public.brain_events (seq);

create or replace function public.brain_events_touch()
returns trigger language plpgsql set search_path = '' as $$
begin
  if old.deleted_at is not null or new.deleted_at is null then return old; end if;
  new.id := old.id;
  new.region := old.region;
  new.note := old.note;
  new.weight := old.weight;
  new.source := old.source;
  new.created_at := old.created_at;
  new.seq := nextval('public.brain_events_seq');
  return new;
end;
$$;
drop trigger if exists brain_events_touch on public.brain_events;
create trigger brain_events_touch before update on public.brain_events
  for each row execute function public.brain_events_touch();

create table if not exists public.brain_state (
  singleton smallint primary key default 1 check (singleton = 1),
  streak int not null default 0 check (streak >= 0),
  last_completed date,
  updated_at timestamptz not null default now()
);
create or replace function public.brain_state_lww()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.updated_at > now() + interval '1 day' then new.updated_at := now(); end if;
  if tg_op = 'UPDATE' and new.updated_at <= old.updated_at then return old; end if;
  return new;
end;
$$;
drop trigger if exists brain_state_lww on public.brain_state;
create trigger brain_state_lww before insert or update on public.brain_state
  for each row execute function public.brain_state_lww();

alter table public.brain_events enable row level security;
alter table public.brain_state enable row level security;
revoke all on public.brain_events, public.brain_state from public, anon, authenticated;
revoke all on sequence public.brain_events_seq from public, anon, authenticated;
grant select, insert, update on public.brain_events, public.brain_state to service_role;
grant usage, select on sequence public.brain_events_seq to service_role;

create or replace function public.nexus_brain_require_server()
returns void language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('role', true), '') <> 'service_role' then
    raise exception 'Server access required' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.nexus_brain_identity()
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform public.nexus_brain_require_server();
  return 'nexus-single-user-gateway';
end;
$$;

create or replace function public.nexus_brain_push_events(p_events jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare item jsonb; changed integer := 0;
begin
  perform public.nexus_brain_require_server();
  if jsonb_typeof(p_events) <> 'array' or jsonb_array_length(p_events) > 200 then
    raise exception 'Invalid events' using errcode = '22023';
  end if;
  for item in select value from jsonb_array_elements(p_events) loop
    insert into public.brain_events (id, region, note, weight, source, created_at)
    values ((item->>'id')::uuid, item->>'region', coalesce(item->>'note',''),
      coalesce((item->>'weight')::int,1), coalesce(item->>'source','manual'),
      coalesce((item->>'created_at')::timestamptz, now()))
    on conflict (id) do nothing;
    if found then changed := changed + 1; end if;
  end loop;
  return changed;
end;
$$;

create or replace function public.nexus_brain_push_deletes(p_ids uuid[])
returns integer language plpgsql security definer set search_path = '' as $$
declare changed integer;
begin
  perform public.nexus_brain_require_server();
  if coalesce(cardinality(p_ids),0) > 50 then raise exception 'Too many ids' using errcode = '22023'; end if;
  update public.brain_events set deleted_at = now()
    where id = any(coalesce(p_ids, array[]::uuid[])) and deleted_at is null;
  get diagnostics changed = row_count;
  return changed;
end;
$$;

create or replace function public.nexus_brain_pull_events(p_since bigint, p_limit integer)
returns setof public.brain_events language plpgsql security definer set search_path = '' as $$
begin
  perform public.nexus_brain_require_server();
  if p_limit < 1 or p_limit > 500 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  return query select * from public.brain_events where seq > greatest(coalesce(p_since,0),0)
    order by seq asc limit p_limit;
end;
$$;

create or replace function public.nexus_brain_pull_state()
returns setof public.brain_state language plpgsql security definer set search_path = '' as $$
begin
  perform public.nexus_brain_require_server();
  return query select * from public.brain_state where singleton = 1;
end;
$$;

create or replace function public.nexus_brain_push_state(p_streak integer, p_last_completed date, p_updated_at timestamptz)
returns setof public.brain_state language plpgsql security definer set search_path = '' as $$
begin
  perform public.nexus_brain_require_server();
  insert into public.brain_state (singleton, streak, last_completed, updated_at)
  values (1, p_streak, p_last_completed, p_updated_at)
  on conflict (singleton) do update set streak = excluded.streak,
    last_completed = excluded.last_completed, updated_at = excluded.updated_at;
  return query select * from public.brain_state where singleton = 1;
end;
$$;

revoke all on function public.nexus_brain_require_server(), public.nexus_brain_identity(),
  public.nexus_brain_push_events(jsonb), public.nexus_brain_push_deletes(uuid[]),
  public.nexus_brain_pull_events(bigint,integer), public.nexus_brain_pull_state(),
  public.nexus_brain_push_state(integer,date,timestamptz) from public, anon, authenticated;
grant execute on function public.nexus_brain_identity(), public.nexus_brain_push_events(jsonb), public.nexus_brain_push_deletes(uuid[]),
  public.nexus_brain_pull_events(bigint,integer), public.nexus_brain_pull_state(),
  public.nexus_brain_push_state(integer,date,timestamptz) to service_role;
commit;
