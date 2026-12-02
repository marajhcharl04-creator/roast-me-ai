-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Battles, Moderation & Account lifecycle
-- Migration 004
-- Run after 001–003.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── PROFILES: moderation columns ────────────────────────────────────────────
alter table public.profiles
  add column if not exists is_banned boolean not null default false,
  add column if not exists banned_reason text;

-- ─── ROAST BATTLES: opening roasts stored on the battle row ─────────────────
-- Replaces the old usage_records metadata hack for pending invites.
alter table public.roast_battles
  add column if not exists challenger_opening_roast text,
  add column if not exists challenger_personality_id text,
  add column if not exists opponent_opening_roast text,
  add column if not exists opponent_personality_id text,
  add column if not exists voting_opens_at timestamptz,
  add column if not exists voting_closes_at timestamptz;

-- ─── BATTLE VOTES ────────────────────────────────────────────────────────────
-- One vote per user per battle, enforced by the primary key. Vote targets
-- are validated by cast_battle_vote() rather than a CHECK constraint
-- (subqueries are not allowed in CHECK constraints).
create table if not exists public.battle_votes (
  battle_id uuid not null references public.roast_battles(id) on delete cascade,
  voter_id uuid not null references auth.users(id) on delete cascade,
  voted_for uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (battle_id, voter_id)
);

create index if not exists idx_battle_votes_battle on public.battle_votes (battle_id);
create index if not exists idx_battle_votes_voter on public.battle_votes (voter_id);

alter table public.battle_votes enable row level security;

create policy "battle_votes_select_all" on public.battle_votes
  for select using (auth.uid() is not null);

-- Votes must come from non-participants on an active battle; participants are
-- blocked in cast_battle_vote() too, but the policy is the RLS backstop.
create policy "battle_votes_insert_own" on public.battle_votes
  for insert with check (
    auth.uid() = voter_id
    and exists (
      select 1 from public.roast_battles rb
      where rb.id = battle_id
        and rb.status = 'active'
        and rb.challenger_id <> auth.uid()
        and rb.opponent_id <> auth.uid()
    )
  );

-- ─── REPORTS: allow admins to update (dismiss/review) ───────────────────────
create policy "reports_update_admin" on public.reports
  for update using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  ) with check (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );

-- ═══════════════════════════════════════════════════════════════════════════
-- BATTLE RPCs
-- ═══════════════════════════════════════════════════════════════════════════

-- accept_battle: opponent accepts, posts their counter-roast, voting opens
-- for 24 hours.
create or replace function public.accept_battle(
  p_battle_id uuid,
  p_opponent_roast text,
  p_opponent_personality_id text
)
returns public.roast_battles
language plpgsql
security definer
set search_path = public
as $$
declare
  battle public.roast_battles;
begin
  select * into battle from public.roast_battles where id = p_battle_id for update;
  if not found then
    raise exception 'Battle not found';
  end if;
  if battle.opponent_id <> auth.uid() then
    raise exception 'Only the challenged opponent can accept this battle';
  end if;
  if battle.status <> 'pending' then
    raise exception 'This battle is no longer pending';
  end if;
  if coalesce(length(trim(p_opponent_roast)), 0) < 10 then
    raise exception 'Your response roast must be at least 10 characters';
  end if;

  update public.roast_battles
  set status = 'active',
      opponent_opening_roast = trim(p_opponent_roast),
      opponent_personality_id = p_opponent_personality_id,
      voting_opens_at = now(),
      voting_closes_at = now() + interval '24 hours'
  where id = p_battle_id
  returning * into battle;

  return battle;
end;
$$;

-- decline_battle: opponent declines; battle is voided with no winner.
create or replace function public.decline_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.roast_battles
  set status = 'completed',
      winner_id = null,
      completed_at = now()
  where id = p_battle_id
    and opponent_id = auth.uid()
    and status = 'pending';
end;
$$;

-- cast_battle_vote: one vote per user, non-participants only, tallies kept
-- on the battle row. Voting window enforced.
create or replace function public.cast_battle_vote(
  p_battle_id uuid,
  p_voted_for uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  battle public.roast_battles;
begin
  select * into battle from public.roast_battles where id = p_battle_id for update;
  if not found then
    raise exception 'Battle not found';
  end if;
  if battle.status <> 'active' then
    raise exception 'Voting is only open while the battle is live';
  end if;
  if battle.voting_closes_at is not null and now() > battle.voting_closes_at then
    raise exception 'Voting has closed for this battle';
  end if;
  if auth.uid() = battle.challenger_id or auth.uid() = battle.opponent_id then
    raise exception 'Battle participants cannot vote in their own battle';
  end if;
  if p_voted_for is distinct from battle.challenger_id
     and p_voted_for is distinct from battle.opponent_id then
    raise exception 'Vote target is not a participant in this battle';
  end if;

  insert into public.battle_votes (battle_id, voter_id, voted_for)
  values (p_battle_id, auth.uid(), p_voted_for);

  if p_voted_for = battle.challenger_id then
    update public.roast_battles
    set challenger_votes = challenger_votes + 1
    where id = p_battle_id;
  else
    update public.roast_battles
    set opponent_votes = opponent_votes + 1
    where id = p_battle_id;
  end if;
end;
$$;

-- finalize_battle: completes an active battle and sets the winner.
-- service_role only (cron / admin). Ties resolve to no winner.
create or replace function public.finalize_battle(p_battle_id uuid)
returns public.roast_battles
language plpgsql
security definer
set search_path = public
as $$
declare
  battle public.roast_battles;
begin
  select * into battle from public.roast_battles where id = p_battle_id for update;
  if not found then
    raise exception 'Battle not found';
  end if;
  if battle.status <> 'active' then
    raise exception 'Battle is not active';
  end if;

  update public.roast_battles
  set status = 'completed',
      winner_id = case
        when challenger_votes > opponent_votes then challenger_id
        when opponent_votes > challenger_votes then opponent_id
        else null
      end,
      completed_at = now()
  where id = p_battle_id
  returning * into battle;

  return battle;
end;
$$;

-- ─── GRANTS / REVOKES ────────────────────────────────────────────────────────
grant execute on function public.accept_battle(uuid, text, text) to authenticated;
grant execute on function public.decline_battle(uuid) to authenticated;
grant execute on function public.cast_battle_vote(uuid, uuid) to authenticated;
revoke execute on function public.finalize_battle(uuid) from authenticated;

-- ─── PG_CRON: auto-finalize battles whose voting window closed ──────────────
-- No-op when pg_cron is not installed on the project.
create or replace function public.schedule_battle_finalization()
returns void
language plpgsql
as $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    delete from cron.job where jobname = 'finalize-battles';
    perform cron.schedule(
      'finalize-battles',
      '*/30 * * * *',
      $job$
        select public.finalize_battle(rb.id)
        from public.roast_battles rb
        where rb.status = 'active'
          and rb.voting_closes_at is not null
          and now() > rb.voting_closes_at;
      $job$
    );
  end if;
end;
$$;

select public.schedule_battle_finalization();
