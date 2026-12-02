-- Battleground — Supabase setup.
-- Paste this whole file into Supabase → SQL Editor → New query, and run it once.
-- It is safe to run again: every statement checks whether its object already exists.

-- =====================================================================
-- 1. Saved fights (the BattleDex), one row per fight, private to its owner
-- =====================================================================

create table if not exists public.fights (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null default auth.uid() references auth.users (id) on delete cascade,
  saved_at      timestamptz not null default now(),
  fighter1      text not null check (char_length(fighter1) between 1 and 60),
  fighter2      text not null check (char_length(fighter2) between 1 and 60),
  winner        text not null check (winner in ('fighter1', 'fighter2')),
  winner_name   text not null,
  reasoning     text not null,
  -- Art status for each fighter: 'ok' (path is set), 'moderation_blocked' or 'failed'.
  image_a_status text not null check (image_a_status in ('ok', 'moderation_blocked', 'failed')),
  image_a_path   text,
  image_b_status text not null check (image_b_status in ('ok', 'moderation_blocked', 'failed')),
  image_b_path   text
);

create index if not exists fights_user_saved_at_idx on public.fights (user_id, saved_at desc);

-- Row-level security: each signed-in user can only see, add and delete their own fights.
alter table public.fights enable row level security;

drop policy if exists "Users read their own fights" on public.fights;
create policy "Users read their own fights" on public.fights
  for select to authenticated using (user_id = auth.uid());

drop policy if exists "Users add their own fights" on public.fights;
create policy "Users add their own fights" on public.fights
  for insert to authenticated with check (user_id = auth.uid());

drop policy if exists "Users delete their own fights" on public.fights;
create policy "Users delete their own fights" on public.fights
  for delete to authenticated using (user_id = auth.uid());

-- =====================================================================
-- 2. Fighter art: a private storage bucket, one folder per user
--    Files live at  <user id>/<fight id>/a.webp  and  .../b.webp
-- =====================================================================

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fight-art', 'fight-art', false, 1048576, array['image/webp', 'image/jpeg'])
on conflict (id) do nothing;

drop policy if exists "Users read their own art" on storage.objects;
create policy "Users read their own art" on storage.objects
  for select to authenticated
  using (bucket_id = 'fight-art' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users upload their own art" on storage.objects;
create policy "Users upload their own art" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'fight-art' and (storage.foldername(name))[1] = auth.uid()::text);

drop policy if exists "Users delete their own art" on storage.objects;
create policy "Users delete their own art" on storage.objects
  for delete to authenticated
  using (bucket_id = 'fight-art' and (storage.foldername(name))[1] = auth.uid()::text);

-- =====================================================================
-- 3. Rate limiting for /api/fight: N requests per window per IP
--    Only the server (secret key) can call this; browsers cannot.
-- =====================================================================

create table if not exists public.rate_limit_hits (
  id     bigint generated always as identity primary key,
  ip     text not null,
  hit_at timestamptz not null default now()
);

create index if not exists rate_limit_hits_ip_hit_at_idx on public.rate_limit_hits (ip, hit_at);

-- RLS on with no policies: the table is invisible to browser clients.
alter table public.rate_limit_hits enable row level security;

-- Records a request from p_ip and returns 0 if it is allowed,
-- or the number of seconds to wait if the limit is already reached.
create or replace function public.check_rate_limit(p_ip text, p_limit int, p_window_seconds int)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  window_start timestamptz := now() - make_interval(secs => p_window_seconds);
  recent_count int;
  oldest       timestamptz;
begin
  -- Serialize requests from the same IP so two at once can't both slip under the limit.
  perform pg_advisory_xact_lock(hashtext(p_ip));

  -- Housekeeping: forget this IP's hits that are outside the window.
  delete from rate_limit_hits where ip = p_ip and hit_at < window_start;
  -- Now and then, also clear out stale rows left behind by IPs that never came back.
  if random() < 0.01 then
    delete from rate_limit_hits where hit_at < now() - interval '1 day';
  end if;

  select count(*), min(hit_at) into recent_count, oldest
  from rate_limit_hits where ip = p_ip;

  if recent_count >= p_limit then
    return greatest(1, ceil(extract(epoch from (oldest + make_interval(secs => p_window_seconds) - now())))::int);
  end if;

  insert into rate_limit_hits (ip) values (p_ip);
  return 0;
end;
$$;

revoke execute on function public.check_rate_limit(text, int, int) from public, anon, authenticated;
grant execute on function public.check_rate_limit(text, int, int) to service_role;
