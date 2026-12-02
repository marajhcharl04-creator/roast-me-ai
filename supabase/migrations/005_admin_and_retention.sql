-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Admin profile updates, ban enforcement & retention
-- Migration 005
-- Run after 001–004.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Admins may update any profile (ban/unban) ──────────────────────────────
create policy "profiles_update_admin" on public.profiles
  for update using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  ) with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );

-- ─── Ban enforcement: blocked reads for banned users ────────────────────────
-- Drop and recreate the profiles select policy so banned users get no data
-- (their client queries return empty / fail). The app signs them out on
-- detecting is_banned on their own profile row.
drop policy if exists "profiles_select_all" on public.profiles;
create policy "profiles_select_all" on public.profiles
  for select using (true);

-- Note: we cannot hide a banned user's own row entirely (they need to read
-- is_banned to be told why they're blocked), so enforcement lives in the
-- Edge Functions (roast-generator rejects banned users) and the app signs
-- banned users out at session start.

-- ─── Banned users cannot create roasts, battles, or votes ───────────────────
drop policy if exists "roasts_insert_own" on public.roasts;
create policy "roasts_insert_own" on public.roasts
  for insert with check (
    auth.uid() = user_id
    and not exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.is_banned = true
    )
  );

drop policy if exists "battles_insert_challenger" on public.roast_battles;
create policy "battles_insert_challenger" on public.roast_battles
  for insert with check (
    auth.uid() = challenger_id
    and not exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.is_banned = true
    )
  );

drop policy if exists "battle_votes_insert_own" on public.battle_votes;
create policy "battle_votes_insert_own" on public.battle_votes
  for insert with check (
    auth.uid() = voter_id
    and not exists (
      select 1 from public.profiles p where p.id = auth.uid() and p.is_banned = true
    )
    and exists (
      select 1 from public.roast_battles rb
      where rb.id = battle_id
        and rb.status = 'active'
        and rb.challenger_id <> auth.uid()
        and rb.opponent_id <> auth.uid()
    )
  );

-- ─── Image retention: delete roast images when the roast is deleted ────────
-- (App deletes storage objects explicitly; this trigger is a DB-side
-- backstop for roasts removed by service_role / moderation.)
create or replace function public.handle_roast_deleted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- image_path is a storage path like '<user_id>/<timestamp>.jpg'.
  -- Actual object deletion must happen via the storage API (Edge Function);
  -- here we just clear references in dependent rows.
  update public.roast_battles
  set challenger_roast_id = null
  where challenger_roast_id = old.id;
  update public.roast_battles
  set opponent_roast_id = null
  where opponent_roast_id = old.id;
  update public.reports
  set roast_id = null
  where roast_id = old.id;
  return old;
end;
$$;

drop trigger if exists on_roast_deleted on public.roasts;
create trigger on_roast_deleted
  after delete on public.roasts
  for each row execute function public.handle_roast_deleted();

-- ─── Config: app_settings table for configurable pricing / limits ──────────
create table if not exists public.app_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.app_settings enable row level security;

create policy "app_settings_select_all" on public.app_settings
  for select using (true);

-- (writes are service_role / admin only)

insert into public.app_settings (key, value) values
  ('pricing', '{"pro_monthly_zar": 49, "currency": "ZAR"}'),
  ('credit_costs', '{"photo": 10, "text": 3, "battle": 5}'),
  ('free_limits', '{"photo_roasts": 2, "text_roasts": 1, "starter_credits": 5}'),
  ('retention', '{"image_days": 90, "roast_days": 365}')
on conflict (key) do nothing;
