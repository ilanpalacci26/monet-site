-- Run with an administrator. Membership is provisioned separately by UUID.
begin;
create table public.monet_members (
  account uuid primary key references auth.users(id) on delete cascade,
  user_name text unique not null check(user_name in ('ilanp','ilanh','moshe'))
);
alter table public.monet_members enable row level security;
revoke all on public.monet_members from public, anon, authenticated;
grant select on public.monet_members to authenticated;
create policy own_membership on public.monet_members for select to authenticated
using (account = (select auth.uid()));

create function public.monet_me() returns text language sql stable security invoker
set search_path = '' as $$
  select user_name from public.monet_members where account = (select auth.uid())
$$;
revoke execute on function public.monet_me() from public, anon;
grant execute on function public.monet_me() to authenticated;

create table public.monet_bookings (
  id bigint generated always as identity primary key,
  user_name text not null default public.monet_me(),
  choice text not null check(choice in ('use_monet1','use_monet2')),
  starts_at timestamptz not null,
  hours integer not null default 6 check(hours in (1,2,3,4,6,8,12,24)),
  ends_at timestamptz not null
);
create index monet_calendar on public.monet_bookings(choice,ends_at);

create table public.monet_queue (
  id bigint generated always as identity primary key,
  user_name text not null default public.monet_me(),
  choice text not null check(choice in ('use_monet1','use_monet2')),
  joined_at timestamptz not null default now(),
  unique(user_name,choice)
);

create table public.monet_history (
  id bigint generated always as identity primary key,
  user_name text not null, choice text not null,
  started_at timestamptz not null, planned_end timestamptz not null,
  released_at timestamptz, comment text,
  unique(user_name,choice,started_at)
);
create index monet_recent on public.monet_history(started_at desc);
insert into public.monet_history(user_name,choice,started_at,planned_end,comment)
select user_name,choice,expires_at-hours*interval '1 hour',expires_at,comment
from public.monet_entries where choice in ('use_monet1','use_monet2')
and expires_at is not null and hours is not null;

-- Replace only the status board's old unrestricted policies.
do $$
declare p record; t text;
begin
  for p in select * from pg_policies where schemaname='public'
    and tablename in ('monet_entries','monet_last_used')
  loop
    execute format('drop policy %I on public.%I',p.policyname,p.tablename);
  end loop;
  foreach t in array array['monet_entries','monet_last_used','monet_bookings','monet_queue','monet_history']
  loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from public, anon, authenticated',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('create policy team_read on public.%I for select to authenticated using ((select public.monet_me()) is not null)',t);
    if t in ('monet_entries','monet_bookings','monet_queue') then
      execute format('create policy own_insert on public.%I for insert to authenticated with check(user_name=(select public.monet_me()))',t);
      execute format('create policy own_delete on public.%I for delete to authenticated using(user_name=(select public.monet_me()))',t);
    end if;
  end loop;
end $$;
grant insert(user_name,choice,hours,comment), update(hours,comment), delete on public.monet_entries to authenticated;
grant insert(choice,starts_at,hours), delete on public.monet_bookings to authenticated;
grant insert(choice), delete on public.monet_queue to authenticated;
create policy own_update on public.monet_entries for update to authenticated
 using(user_name=(select public.monet_me())) with check(user_name=(select public.monet_me()));

create schema if not exists monet_internal;
revoke all on schema monet_internal from public, anon, authenticated;

create function monet_internal.guard_slot() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.choice not in ('use_monet1','use_monet2') then return new; end if;
  perform pg_advisory_xact_lock(72861,case new.choice when 'use_monet1' then 1 else 2 end);
  if tg_table_name='monet_bookings' then
    new.ends_at := new.starts_at + new.hours * interval '1 hour';
    if not isfinite(new.starts_at) or new.starts_at <= now() then raise exception 'future_only'; end if;
    if exists(select from public.monet_bookings b where b.choice=new.choice
      and b.starts_at < new.ends_at and b.ends_at > new.starts_at)
      or exists(select from public.monet_entries e where e.choice=new.choice
      and (e.expires_at is null or e.expires_at > new.starts_at))
    then raise exception 'slot_taken'; end if;
  elsif exists(select from public.monet_bookings b where b.choice=new.choice
    and b.user_name <> new.user_name and b.starts_at < new.expires_at and b.ends_at > now())
  then raise exception 'slot_taken'; end if;
  return new;
end $$;
-- Alphabetical order places this after monet_set_window.
create trigger monet_validate_slot before insert or update on public.monet_entries
for each row execute function monet_internal.guard_slot();
create trigger validate_booking before insert on public.monet_bookings
for each row execute function monet_internal.guard_slot();

-- History is writable only via this trigger, never through the client API.
create function monet_internal.record_session() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.monet_entries;
  started timestamptz;
  stopped timestamptz;
begin
  if tg_op='DELETE' then r := old; else r := new; end if;
  if r.choice not in ('use_monet1','use_monet2') then return null; end if;
  if auth.uid() is null or not exists(select from public.monet_members
       where account=auth.uid() and user_name=r.user_name) then raise exception 'not_member'; end if;
  started := coalesce(r.expires_at-r.hours*interval '1 hour',r.created_at);
  if tg_op='DELETE' then
    stopped := least(clock_timestamp(),r.expires_at);
    update public.monet_history set released_at=stopped
      where user_name=r.user_name and choice=r.choice and started_at=started;
    insert into public.monet_last_used(monet_key,user_name,updated_at,comment)
      values(substr(r.choice,5),r.user_name,stopped,r.comment)
      on conflict(monet_key) do update set user_name=excluded.user_name,
        updated_at=excluded.updated_at,comment=excluded.comment
      where public.monet_last_used.updated_at < excluded.updated_at;
    delete from public.monet_bookings where choice=r.choice and user_name=r.user_name
      and starts_at <= now() and ends_at > now();
  else
    insert into public.monet_history(user_name,choice,started_at,planned_end,comment)
      values(r.user_name,r.choice,started,r.expires_at,r.comment)
      on conflict(user_name,choice,started_at) do update
        set planned_end=excluded.planned_end,comment=excluded.comment;
    delete from public.monet_queue where user_name=r.user_name and choice=r.choice;
  end if;
  return null;
end $$;
revoke execute on all functions in schema monet_internal from public, anon, authenticated;
create trigger record_session after insert or update or delete on public.monet_entries
for each row execute function monet_internal.record_session();

create policy monet_listen on realtime.messages for select to authenticated
using ((select public.monet_me()) is not null and (select realtime.topic()) in
 ('monet:ilanp','monet:ilanh','monet:moshe') and extension in ('presence','broadcast'));
create policy monet_publish on realtime.messages for insert to authenticated
with check ((select realtime.topic()) = 'monet:' || (select public.monet_me())
 and extension in ('presence','broadcast'));
alter publication supabase_realtime add table public.monet_bookings,public.monet_queue,public.monet_history;
commit;
