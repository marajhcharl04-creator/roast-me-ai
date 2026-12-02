-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Initial Schema
-- Migration 001
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Extensions ─────────────────────────────────────────────────────────────
-- gen_random_uuid() is built-in on Supabase hosted Postgres (pgcrypto).
-- uuid-ossp is not required.

-- ─── PROFILES ────────────────────────────────────────────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text unique not null check (char_length(username) between 3 and 20),
  display_name text,
  avatar_url text,
  is_admin boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── SUBSCRIPTIONS ───────────────────────────────────────────────────────────
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  status text not null default 'free'
    check (status in ('free', 'pro', 'cancelled')),
  plan text not null default 'free',
  credits_remaining integer not null default 0
    check (credits_remaining >= 0),
  credits_reset_at timestamptz,
  stripe_customer_id text,          -- null for now (web payments later)
  google_play_token text,           -- null for now (Google Play billing later)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ─── ROASTS ──────────────────────────────────────────────────────────────────
create table if not exists public.roasts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  roast_type text not null check (roast_type in ('photo', 'text')),
  personality_id text not null,
  intensity smallint not null default 3 check (intensity between 1 and 5),
  input_text text,
  image_path text,
  roasts jsonb not null default '[]'::jsonb,   -- array of 5 roast strings
  selected_roast text,
  credits_used integer not null default 0,
  created_at timestamptz not null default now()
);

-- ─── ROAST BATTLES ──────────────────────────────────────────────────────────
create table if not exists public.roast_battles (
  id uuid primary key default gen_random_uuid(),
  challenger_id uuid not null references auth.users(id) on delete cascade,
  opponent_id uuid not null references auth.users(id) on delete cascade,
  challenger_roast_id uuid references public.roasts(id) on delete set null,
  opponent_roast_id uuid references public.roasts(id) on delete set null,
  status text not null default 'pending'
    check (status in ('pending', 'active', 'completed')),
  winner_id uuid references auth.users(id) on delete set null,
  challenger_votes integer not null default 0 check (challenger_votes >= 0),
  opponent_votes integer not null default 0 check (opponent_votes >= 0),
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint no_self_battle check (challenger_id <> opponent_id)
);

-- ─── USAGE RECORDS ──────────────────────────────────────────────────────────
create table if not exists public.usage_records (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  action_type text not null,
  credits_used integer not null default 0,
  ai_tokens_used integer,
  ai_cost_estimate numeric(10, 4),
  metadata jsonb,
  created_at timestamptz not null default now()
);

-- ─── REPORTS ────────────────────────────────────────────────────────────────
create table if not exists public.reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references auth.users(id) on delete cascade,
  reported_user_id uuid references auth.users(id) on delete set null,
  roast_id uuid references public.roasts(id) on delete set null,
  reason text not null,
  status text not null default 'pending'
    check (status in ('pending', 'reviewed', 'dismissed')),
  created_at timestamptz not null default now()
);

-- ═══════════════════════════════════════════════════════════════════════════
-- INDEXES
-- ═══════════════════════════════════════════════════════════════════════════

-- profiles
create index if not exists idx_profiles_user_id on public.profiles (id);

-- roasts
create index if not exists idx_roasts_user_id on public.roasts (user_id);
create index if not exists idx_roasts_created_at_desc on public.roasts (created_at desc);

-- roast_battles
create index if not exists idx_battles_challenger on public.roast_battles (challenger_id);
create index if not exists idx_battles_opponent on public.roast_battles (opponent_id);
create index if not exists idx_battles_created_at_desc on public.roast_battles (created_at desc);

-- usage_records
create index if not exists idx_usage_user_id on public.usage_records (user_id);
create index if not exists idx_usage_created_at_desc on public.usage_records (created_at desc);

-- reports
create index if not exists idx_reports_status on public.reports (status);

-- ═══════════════════════════════════════════════════════════════════════════
-- ROW LEVEL SECURITY
-- ═══════════════════════════════════════════════════════════════════════════

alter table public.profiles enable row level security;
alter table public.subscriptions enable row level security;
alter table public.roasts enable row level security;
alter table public.roast_battles enable row level security;
alter table public.usage_records enable row level security;
alter table public.reports enable row level security;

-- ─── Profiles: read all, write own ───────────────────────────────────────────
create policy "profiles_select_all" on public.profiles
  for select using (true);

create policy "profiles_insert_own" on public.profiles
  for insert with check (auth.uid() = id);

create policy "profiles_update_own" on public.profiles
  for update using (auth.uid() = id) with check (auth.uid() = id);

-- ─── Subscriptions: read own only; service_role writes ──────────────────────
create policy "subscriptions_select_own" on public.subscriptions
  for select using (auth.uid() = user_id);

-- (insert/update/delete intentionally restricted to service_role, which
-- bypasses RLS — clients must never mutate credit balances)

-- ─── Roasts: users CRUD own; public roasts readable when referenced in
--     active battles ──────────────────────────────────────────────────────────
create policy "roasts_select_own" on public.roasts
  for select using (auth.uid() = user_id);

create policy "roasts_select_battle_public" on public.roasts
  for select using (
    exists (
      select 1 from public.roast_battles rb
      where (rb.challenger_roast_id = roasts.id or rb.opponent_roast_id = roasts.id)
        and rb.status in ('active', 'completed')
    )
  );

create policy "roasts_insert_own" on public.roasts
  for insert with check (auth.uid() = user_id);

create policy "roasts_update_own" on public.roasts
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

create policy "roasts_delete_own" on public.roasts
  for delete using (auth.uid() = user_id);

-- ─── Roast Battles: participants read, challenge creation ───────────────────
create policy "battles_select_participant" on public.roast_battles
  for select using (auth.uid() = challenger_id or auth.uid() = opponent_id);

create policy "battles_insert_challenger" on public.roast_battles
  for insert with check (auth.uid() = challenger_id);

create policy "battles_update_participant" on public.roast_battles
  for update using (auth.uid() = challenger_id or auth.uid() = opponent_id)
  with check (auth.uid() = challenger_id or auth.uid() = opponent_id);

-- ─── Usage Records: read own; service_role writes ───────────────────────────
create policy "usage_select_own" on public.usage_records
  for select using (auth.uid() = user_id);

-- (insert/update/delete restricted to service_role)

-- ─── Reports: users create; service_role manages ────────────────────────────
create policy "reports_insert_authenticated" on public.reports
  for insert with check (auth.uid() = reporter_id);

create policy "reports_select_reporter" on public.reports
  for select using (auth.uid() = reporter_id);

-- (update/delete restricted to service_role for moderation)
