create table public.monet_messages (
  id bigint generated always as identity primary key,
  request_id uuid not null unique default gen_random_uuid(),
  user_name text not null check (user_name in ('ilanh','ilanp','moshe')),
  message text not null check (char_length(btrim(message)) between 1 and 280),
  created_at timestamptz not null default clock_timestamp()
);

insert into public.monet_messages(user_name,message,created_at)
select user_name,message,published_at from public.monet_announcement;

alter table public.monet_messages enable row level security;
revoke all on public.monet_messages from public, anon, authenticated;
grant select, insert(request_id,user_name,message) on public.monet_messages to anon, authenticated;
create policy message_read on public.monet_messages for select to anon, authenticated using (true);
create policy message_write on public.monet_messages for insert to anon, authenticated with check (true);

create function monet_internal.limit_chat_rate() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(72861, 3);
  if (select count(*) from public.monet_messages
      where created_at >= clock_timestamp() - interval '10 seconds') >= 8 then
    raise exception 'chat_rate_limited';
  end if;
  new.created_at := clock_timestamp();
  return new;
end $$;
revoke execute on function monet_internal.limit_chat_rate() from public, anon, authenticated;
create index monet_messages_created on public.monet_messages (created_at desc);
create trigger limit_chat_rate before insert on public.monet_messages
for each row execute function monet_internal.limit_chat_rate();
alter publication supabase_realtime add table public.monet_messages;
