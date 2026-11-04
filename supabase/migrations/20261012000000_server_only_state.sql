-- Server-only sync gateway: /api/state authenticates X-Nexus-Key.
-- Apply after 20261007000000_rls_passphrase_events.sql. Existing data is retained.
begin;
alter table public.nexus_state enable row level security;
alter table public.nexus_events enable row level security;
-- Remove every legacy policy, including custom anonymous allow policies.
do $$
declare policy record;
begin
  for policy in select schemaname, tablename, policyname from pg_policies
    where schemaname = 'public' and tablename in ('nexus_state', 'nexus_events')
  loop
    execute format('drop policy %I on %I.%I', policy.policyname, policy.schemaname, policy.tablename);
  end loop;
end;
$$;
revoke all on public.nexus_state, public.nexus_events from public, anon, authenticated;
grant select, insert, update, delete on public.nexus_state to service_role;
grant select, insert on public.nexus_events to service_role;

-- Existing SECURITY DEFINER RPCs retain transactional insert-only/idempotent
-- behavior, but are now service-role-only instead of passphrase accessible.
create or replace function public.nexus_require_passphrase()
returns void language plpgsql security definer
set search_path = pg_catalog, public
as $$
begin
  if current_setting('role', true) <> 'service_role' then
    raise exception 'Server access required' using errcode = '42501';
  end if;
end;
$$;
revoke all on function public.nexus_require_passphrase() from public, anon, authenticated;
revoke all on function public.get_state(text), public.set_state(text,jsonb,boolean),
  public.nexus_state_updated_at(text), public.append_events(jsonb), public.get_events(timestamptz)
  from public, anon, authenticated;
grant execute on function public.get_state(text), public.set_state(text,jsonb,boolean),
  public.nexus_state_updated_at(text), public.append_events(jsonb), public.get_events(timestamptz)
  to service_role;
commit;
