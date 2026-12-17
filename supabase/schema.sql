-- Elite Trading Club — Supabase schema
-- Run once in Supabase Dashboard -> SQL Editor -> New query -> Run.

create table if not exists public.profiles (
  id text primary key,                -- existing Elite Trading Club account id
  auth_id uuid unique,                -- fill later if/when Supabase Auth is adopted
  email text not null default '',
  display_name text not null default '',
  ghost_variant text not null default 'original'
    check (ghost_variant in ('original','classic','gold','mint','violet','rose','cyan','shadow','pumpkin')),
  points integer not null default 0 check (points >= 0),
  tier text not null default 'Bronze',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_touch on public.profiles;
create trigger profiles_touch
  before update on public.profiles
  for each row execute function public.touch_updated_at();

alter table public.profiles enable row level security;

-- The website server upserts profiles with the anon key, so anon needs
-- insert/update. Reads stay closed to anon (no select policy = no rows),
-- which keeps member emails private. Tighten later with Supabase Auth:
-- replace these with auth.uid() = auth_id policies.
drop policy if exists "profiles anon insert" on public.profiles;
create policy "profiles anon insert"
  on public.profiles for insert
  to anon
  with check (true);

drop policy if exists "profiles anon update" on public.profiles;
create policy "profiles anon update"
  on public.profiles for update
  to anon
  using (true)
  with check (true);
