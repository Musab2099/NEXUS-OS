-- NEXUS single-user passphrase-gated state and append-only events.
-- Apply in the SQL editor, then initialize as the database owner:
--   select public.set_passphrase(null, 'YOUR-PASSPHRASE');
-- Passphrase changes are administrator-only. No application-side rate-limit
-- is claimed: transaction rollbacks cannot persist failed-attempt counters.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table if not exists public.nexus_passphrase (
  locked boolean primary key default true check (locked),
  passphrase_hash text
);
insert into public.nexus_passphrase values (true, null) on conflict do nothing;
alter table public.nexus_passphrase enable row level security;
revoke all on public.nexus_passphrase from public, anon, authenticated;

create or replace function public.nexus_passphrase_verify(candidate text)
returns boolean language sql security definer
set search_path = pg_catalog, public, extensions
as $$
  select coalesce(passphrase_hash = crypt(candidate, passphrase_hash), false)
  from public.nexus_passphrase where locked;
$$;
revoke all on function public.nexus_passphrase_verify(text) from public, anon, authenticated;

create or replace function public.set_passphrase(current text, next text)
returns void language plpgsql security definer
set search_path = pg_catalog, public, extensions
as $$
declare existing text;
begin
  if next is null or length(next) < 8 then
    raise exception 'Passphrase must be at least 8 characters' using errcode = 'P0002';
  end if;
  select passphrase_hash into existing from public.nexus_passphrase where locked for update;
  if existing is not null and not public.nexus_passphrase_verify(current) then
    raise exception 'Current passphrase is incorrect' using errcode = 'P0003';
  end if;
  update public.nexus_passphrase set passphrase_hash = crypt(next, gen_salt('bf', 12)) where locked;
end;
$$;
revoke all on function public.set_passphrase(text, text) from public, anon, authenticated;

create or replace function public.nexus_require_passphrase()
returns void language plpgsql security definer
set search_path = pg_catalog, public, extensions
as $$
begin
  if not public.nexus_passphrase_verify(
    coalesce(nullif(current_setting('request.headers', true), ''), '{}')::jsonb ->> 'x-nexus-passphrase') then
    raise exception 'Passphrase required' using errcode = 'P1001';
  end if;
end;
$$;
revoke all on function public.nexus_require_passphrase() from public, anon, authenticated;

alter table public.nexus_state enable row level security;
drop policy if exists "nexus_state anon full access" on public.nexus_state;
drop policy if exists "Users can manage their own app state" on public.nexus_state;
revoke all on public.nexus_state from public, anon, authenticated;

create or replace function public.get_state(p_key text)
returns table (key text, data jsonb, updated_at timestamptz)
language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  perform public.nexus_require_passphrase();
  return query select s.key, s.data, s.updated_at from public.nexus_state s
    where s.user_id = 'nexus-ibrahim' and s.key = p_key;
end;
$$;

create or replace function public.set_state(p_key text, p_data jsonb, p_insert_only boolean default false)
returns timestamptz language plpgsql security definer set search_path = pg_catalog, public
as $$
declare stored timestamptz;
begin
  perform public.nexus_require_passphrase();
  if p_key is null or p_key = '' then
    raise exception 'Key is required' using errcode = 'P0002';
  end if;
  if p_data is null then
    delete from public.nexus_state where user_id = 'nexus-ibrahim' and key = p_key;
    return null;
  end if;
  if p_insert_only then
    insert into public.nexus_state (user_id, key, data, updated_at)
    values ('nexus-ibrahim', p_key, p_data, now()) on conflict (user_id, key) do nothing;
  else
    insert into public.nexus_state (user_id, key, data, updated_at)
    values ('nexus-ibrahim', p_key, p_data, now()) on conflict (user_id, key)
    do update set data = excluded.data, updated_at = excluded.updated_at;
  end if;
  select s.updated_at into stored from public.nexus_state s
    where s.user_id = 'nexus-ibrahim' and s.key = p_key;
  return stored;
end;
$$;

create or replace function public.nexus_state_updated_at(p_key text)
returns timestamptz language plpgsql security definer set search_path = pg_catalog, public
as $$
declare stored timestamptz;
begin
  perform public.nexus_require_passphrase();
  select s.updated_at into stored from public.nexus_state s
    where s.user_id = 'nexus-ibrahim' and s.key = p_key;
  return stored;
end;
$$;

-- Text IDs match deterministic client event IDs (not UUIDs).
create table if not exists public.nexus_events (
  id text primary key,
  ts timestamptz not null,
  module text not null,
  type text not null,
  value jsonb not null default '{}'::jsonb,
  meta jsonb not null default '{}'::jsonb,
  source_key text
);
create unique index if not exists nexus_events_source_unique_idx
  on public.nexus_events(module, type, source_key) where source_key is not null;
create index if not exists nexus_events_ts_idx on public.nexus_events(ts);
alter table public.nexus_events enable row level security;
revoke all on public.nexus_events from public, anon, authenticated;

create or replace function public.append_events(events jsonb)
returns integer language plpgsql security definer set search_path = pg_catalog, public
as $$
declare item jsonb; inserted integer := 0; affected integer;
begin
  perform public.nexus_require_passphrase();
  if events is null or jsonb_typeof(events) <> 'array' then
    raise exception 'Events must be a JSON array' using errcode = 'P0002';
  end if;
  for item in select * from jsonb_array_elements(events) loop
    insert into public.nexus_events(id, ts, module, type, value, meta, source_key)
    values (item ->> 'id', (item ->> 'ts')::timestamptz, item ->> 'module', item ->> 'type',
      coalesce(item -> 'value', '{}'::jsonb), coalesce(item -> 'meta', '{}'::jsonb), item ->> 'sourceKey')
    on conflict do nothing;
    get diagnostics affected = row_count;
    inserted := inserted + affected;
  end loop;
  return inserted;
end;
$$;

create or replace function public.get_events(p_since timestamptz default null)
returns setof public.nexus_events language plpgsql security definer set search_path = pg_catalog, public
as $$
begin
  perform public.nexus_require_passphrase();
  return query select e.* from public.nexus_events e
    where p_since is null or e.ts > p_since order by e.ts, e.id;
end;
$$;
revoke all on function public.get_state(text), public.set_state(text,jsonb,boolean),
  public.nexus_state_updated_at(text), public.append_events(jsonb), public.get_events(timestamptz) from public;
grant execute on function public.get_state(text), public.set_state(text,jsonb,boolean),
  public.nexus_state_updated_at(text), public.append_events(jsonb), public.get_events(timestamptz) to anon, authenticated;

-- Mirror the client's deterministic source IDs so pulling migrated events
-- and replaying local state cannot double-count the same activity.
create or replace function public.nexus_event_id(prefix text, parts text[])
returns text language plpgsql set search_path = pg_catalog
as $$
declare source text := prefix || '|' || array_to_string(parts, '|');
  hash bigint := 5381; i integer; n bigint; encoded text := ''; digits text := '0123456789abcdefghijklmnopqrstuvwxyz'; size_encoded text := '';
begin
  for i in 1..length(source) loop
    hash := ((hash * 33) # ascii(substr(source, i, 1))) & 4294967295;
  end loop;
  n := hash;
  loop encoded := substr(digits, (n % 36)::integer + 1, 1) || encoded; n := n / 36; exit when n = 0; end loop;
  n := length(source);
  loop size_encoded := substr(digits, (n % 36)::integer + 1, 1) || size_encoded; n := n / 36; exit when n = 0; end loop;
  return 'e' || encoded || '-' || size_encoded;
end;
$$;
revoke all on function public.nexus_event_id(text,text[]) from public, anon, authenticated;

insert into public.nexus_events(id,ts,module,type,value,meta,source_key)
select public.nexus_event_id('log', array[l->>'date', coalesce(l->>'ts','undefined'), l->>'xp', coalesce(l->>'name','')]),
  case when coalesce(l->>'ts','') ~ '^\d+$' and (l->>'ts')::numeric > 0 then to_timestamp((l->>'ts')::numeric / 1000)
    else (l->>'date' || 'T12:00:00Z')::timestamptz end,
  case when l->>'name' = 'Gym Workout' or l->>'name' like 'Completed workout%' then 'gym'
    when l->>'name' like '%All daily habits%' or l->>'name' like '%Bedtime Stretch%' then 'habits' else 'grind' end,
  case when l->>'name' = 'Gym Workout' or l->>'name' like 'Completed workout%' then 'workout_bonus'
    when l->>'name' like '%All daily habits%' or l->>'name' like '%Bedtime Stretch%' then 'habit_bonus' else 'xp' end,
  jsonb_build_object('xp',(l->>'xp')::numeric,'cat',l->>'cat','name',l->>'name'),
  jsonb_build_object('date',l->>'date','goalIdx',l->'goalIdx','goalUnits',l->'goalUnits'), null
from public.nexus_state s cross join lateral jsonb_array_elements(coalesce(s.data->'logs','[]')) l
where s.user_id = 'nexus-ibrahim' and s.key = 'grind_log_v1' on conflict do nothing;

insert into public.nexus_events(id,ts,module,type,value,meta,source_key)
select public.nexus_event_id('habit',array[h.habit, right(s.key,10)]),
  (right(s.key,10)||'T12:00:00Z')::timestamptz, 'habits','habit_done',
  jsonb_build_object('habitId',h.habit),jsonb_build_object('date',right(s.key,10)),null
from public.nexus_state s cross join lateral jsonb_array_elements_text(s.data) h(habit)
where s.user_id = 'nexus-ibrahim' and s.key ~ '^wellness:done:\d{4}-\d{2}-\d{2}$' on conflict do nothing;

insert into public.nexus_events(id,ts,module,type,value,meta,source_key)
select public.nexus_event_id('skill', array[skill.key, session->>'date', session->>'value', coalesce(session->>'ts','')]),
  case when coalesce(session->>'ts','') ~ '^\d+$' and (session->>'ts')::numeric > 0 then to_timestamp((session->>'ts')::numeric/1000)
    else (session->>'date'||'T12:00:00Z')::timestamptz end,
  'skills','session',jsonb_build_object('skill',skill.key,'value',(session->>'value')::numeric,
    'unit',session->>'unit','level',session->'level','note',session->>'note'),
  jsonb_build_object('date',session->>'date'),null
from public.nexus_state s cross join lateral jsonb_each(s.data) skill
cross join lateral jsonb_array_elements(coalesce(skill.value->'sessions','[]')) session
where s.user_id = 'nexus-ibrahim' and s.key = 'cali_skills_v1' on conflict do nothing;

insert into public.nexus_events(id,ts,module,type,value,meta,source_key)
select 'legacy-gym-' || done.key, (done.key||'T12:00:00Z')::timestamptz,'gym','workout_done',
  jsonb_build_object('count',done.value),jsonb_build_object('date',done.key), 'ibrahim_gym_done:'||done.key
from public.nexus_state s cross join lateral jsonb_each(s.data) done
where s.user_id = 'nexus-ibrahim' and s.key = 'ibrahim_gym_done' and done.value::text::numeric > 0
on conflict do nothing;
-- Original JSON documents (including wellness and per-set workout detail)
-- remain unchanged; no legacy data is deleted by this migration.
commit;
