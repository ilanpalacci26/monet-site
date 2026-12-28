create table public.monet_booking_history (
  id bigint primary key,
  user_name text not null,
  choice text not null,
  started_at timestamptz not null,
  planned_end timestamptz not null,
  released_at timestamptz,
  effective_end timestamptz generated always as (coalesce(released_at, planned_end)) stored
);
alter table public.monet_booking_history enable row level security;
revoke all on public.monet_booking_history from public, anon, authenticated;
grant select on public.monet_booking_history to anon, authenticated;
create policy booking_history_read on public.monet_booking_history for select to anon, authenticated using (true);
create index monet_booking_history_owner on public.monet_booking_history (user_name, choice, started_at);
create index monet_booking_history_recent on public.monet_booking_history (choice, effective_end desc);

create function monet_internal.record_booking_usage() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  stopped timestamptz := statement_timestamp();
begin
  if tg_op = 'INSERT' then
    insert into public.monet_booking_history (id,user_name,choice,started_at,planned_end)
    values (new.id,new.user_name,new.choice,new.starts_at,new.ends_at);
  elsif stopped <= old.starts_at then
    delete from public.monet_booking_history where id = old.id;
  elsif stopped < old.ends_at then
    update public.monet_booking_history set released_at = stopped where id = old.id;
  end if;
  return null;
end $$;
revoke execute on function monet_internal.record_booking_usage() from public, anon, authenticated;
create trigger record_booking_usage after insert or delete on public.monet_bookings
for each row execute function monet_internal.record_booking_usage();

insert into public.monet_booking_history (id,user_name,choice,started_at,planned_end)
select id,user_name,choice,starts_at,ends_at from public.monet_bookings;

-- A legacy manual check-in can overlap the same member's reservation.
-- Keep only the portion of the manual session outside recorded reservation time.
create view public.monet_usage_history with (security_invoker = true) as
select 'booking-' || b.id as id, b.user_name,b.choice,b.started_at,b.planned_end,b.released_at,
       'booking'::text as source
from public.monet_booking_history b
union all
select 'session-' || h.id || '-' || extract(epoch from lower(segment)), h.user_name,h.choice,
       lower(segment),
       case when upper(segment) = coalesce(h.released_at,h.planned_end) then h.planned_end
            else upper(segment) end,
       case when upper(segment) = coalesce(h.released_at,h.planned_end) then h.released_at end,
       'session'
from public.monet_history h
cross join lateral unnest(
  tstzmultirange(tstzrange(h.started_at,greatest(h.started_at,coalesce(h.released_at,h.planned_end))))
  - coalesce((
    select range_agg(tstzrange(b.started_at,b.effective_end))
    from public.monet_booking_history b
    where b.user_name = h.user_name and b.choice = h.choice
      and b.effective_end > h.started_at and b.started_at < coalesce(h.released_at,h.planned_end)
  ), '{}'::tstzmultirange)
) as remaining(segment);

create view public.monet_last_booking_use with (security_invoker = true) as
select distinct on (choice) choice,user_name,effective_end as updated_at
from public.monet_booking_history
where effective_end <= now()
order by choice,effective_end desc,id desc;

revoke all on public.monet_usage_history,public.monet_last_booking_use from public,anon,authenticated;
grant select on public.monet_usage_history,public.monet_last_booking_use to anon,authenticated;
