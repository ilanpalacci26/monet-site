-- Existing rows stay untouched. Old clients submitting null get six hours.
create or replace function public.monet_set_window()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  started timestamptz := statement_timestamp();
begin
  if new.choice in ('use_monet1','use_monet2') then
    -- Serialize contenders before the existing single-holder trigger reads.
    perform pg_advisory_xact_lock(72861, case new.choice when 'use_monet1' then 1 else 2 end);
  end if;
  new.hours := coalesce(new.hours, 6);
  if new.hours not in (1,2,3,4,6,8,12,24) then
    raise exception 'invalid_monet_duration';
  end if;
  if tg_op = 'UPDATE' and old.expires_at > statement_timestamp()
      and old.hours is not null and old.choice = new.choice and old.user_name = new.user_name then
    started := old.expires_at - old.hours * interval '1 hour';
  end if;
  new.created_at := started;
  new.updated_at := clock_timestamp();
  new.expires_at := started + new.hours * interval '1 hour';
  if new.expires_at <= statement_timestamp() then
    raise exception 'monet_duration_already_elapsed';
  end if;
  return new;
end;
$$;
revoke execute on function public.monet_set_window() from public, anon, authenticated;
create trigger monet_set_window before insert or update on public.monet_entries
for each row execute function public.monet_set_window();
