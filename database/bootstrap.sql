create role anon nologin;
create role authenticated nologin;

create table public.monet_entries (
  id bigint generated always as identity primary key,
  user_name text not null check (user_name in ('janos','ilanh','ilanp','moshe')),
  choice text not null check (choice in ('use_monet1','use_monet2','need_one','need_both')),
  comment text,
  hours numeric,
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_name,choice)
);
create table public.monet_last_used (
  monet_key text primary key check (monet_key in ('monet1','monet2')),
  user_name text not null check (user_name in ('janos','ilanh','ilanp','moshe')),
  comment text,
  updated_at timestamptz not null default now()
);
create function public.enforce_single_monet_holder() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.choice in ('use_monet1','use_monet2') and exists (
    select from public.monet_entries where choice = new.choice
    and user_name <> new.user_name and (expires_at is null or expires_at > now())
  ) then raise exception 'monet_already_in_use'; end if;
  return new;
end $$;
create trigger trg_enforce_single_monet_holder before insert or update on public.monet_entries
for each row execute function public.enforce_single_monet_holder();
revoke execute on function public.enforce_single_monet_holder() from public;

create table public.monet_presence (
  user_name text primary key check (user_name in ('ilanh','ilanp','moshe')),
  seen_at timestamptz not null default now()
);
alter table public.monet_presence enable row level security;
grant select,insert,update on public.monet_presence to anon;
create policy board_presence on public.monet_presence to anon using (true) with check (true);
