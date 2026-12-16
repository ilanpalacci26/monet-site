create table public.monet_announcement (
  id boolean primary key default true check (id),
  user_name text not null check (user_name in ('ilanh', 'ilanp', 'moshe')),
  message text not null check (char_length(btrim(message)) between 1 and 280),
  published_at timestamptz not null default clock_timestamp()
);

alter table public.monet_announcement enable row level security;
revoke all on public.monet_announcement from public, anon, authenticated;
grant select, insert(id, user_name, message), update(id, user_name, message)
  on public.monet_announcement to anon, authenticated;
create policy announcement_read on public.monet_announcement for select to anon, authenticated using (true);
create policy announcement_insert on public.monet_announcement for insert to anon, authenticated with check (true);
create policy announcement_update on public.monet_announcement for update to anon, authenticated using (true) with check (true);

create function monet_internal.stamp_announcement() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  new.published_at := clock_timestamp();
  return new;
end $$;
revoke execute on function monet_internal.stamp_announcement() from public, anon, authenticated;
create trigger stamp_announcement before update on public.monet_announcement
for each row execute function monet_internal.stamp_announcement();

alter publication supabase_realtime add table public.monet_announcement;
