-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Security hardening, battle RPC fixes, and cron scheduling
-- Migration 014  (runs after 001–013)
--
-- Resolves:
--   P1-A  cast_battle_vote / decline_battle / get_user_credits still had
--         anon/PUBLIC EXECUTE grants despite logic being correct.
--   P6    Add explicit auth.uid() not null guards to cast_battle_vote and
--         decline_battle as defence-in-depth (anon call → uid() = null
--         previously allowed the WHERE to silently match nothing rather than
--         raising a clear error).
--   P5-6  Schedule reset_monthly_credits() via pg_cron (already installed
--         on the project — cron.launch_active_jobs = on, cron.job schema
--         confirmed absent because extension was enabled but schema not yet
--         created via the Supabase dashboard extension toggle; this migration
--         enables it safely via a DO block so it's idempotent).
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─────────────────────────────────────────────────────────────────────────────
-- P1-A / P6: Revoke anon/PUBLIC from cast_battle_vote, decline_battle,
--             get_user_credits and re-CREATE with explicit auth guards.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. get_user_credits — read-only but should not be callable by anon since
--    it exposes any user's credit balance by UUID.
--    Fix: add auth.uid() is not null guard; revoke from public, anon.
create or replace function public.get_user_credits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
stable
as $$
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;
  return coalesce(
    (select credits_remaining
       from public.subscriptions
      where user_id = p_user_id),
    0
  );
end;
$$;

revoke execute on function public.get_user_credits(uuid) from public, anon;
grant  execute on function public.get_user_credits(uuid) to authenticated, service_role;


-- 2. decline_battle — anon uid() is null so the WHERE (opponent_id = null)
--    never matched anything, but it should raise a clear error and not be
--    callable at all by unauthenticated callers.
create or replace function public.decline_battle(p_battle_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  affected integer;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  update public.roast_battles
  set status       = 'completed',
      winner_id    = null,
      completed_at = now()
  where id          = p_battle_id
    and opponent_id = auth.uid()
    and status      = 'pending';

  get diagnostics affected = row_count;
  if affected = 0 then
    -- Either battle not found, caller is not the opponent, or not pending.
    -- We don't distinguish to avoid information leakage.
    raise exception 'Battle not found, already resolved, or you are not the opponent'
      using errcode = '42501';
  end if;
end;
$$;

revoke execute on function public.decline_battle(uuid) from public, anon;
grant  execute on function public.decline_battle(uuid) to authenticated;


-- 3. cast_battle_vote — anon uid() is null; the participant check
--    (auth.uid() = challenger_id) would be false for null, letting an
--    unauthenticated caller through to the INSERT where voter_id = null
--    would violate the NOT NULL FK and raise a Postgres error — but that's
--    an ugly implicit failure. Explicit auth guard + clean revoke.
create or replace function public.cast_battle_vote(
  p_battle_id uuid,
  p_voted_for uuid
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  battle public.roast_battles;
begin
  if auth.uid() is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Lock the battle row to prevent concurrent duplicate votes
  select * into battle
  from public.roast_battles
  where id = p_battle_id
  for update;

  if not found then
    raise exception 'Battle not found';
  end if;

  if battle.status <> 'active' then
    raise exception 'Voting is only open while the battle is live';
  end if;

  if battle.voting_closes_at is not null and now() > battle.voting_closes_at then
    raise exception 'Voting has closed for this battle';
  end if;

  -- Participants cannot vote in their own battle
  if auth.uid() = battle.challenger_id or auth.uid() = battle.opponent_id then
    raise exception 'Battle participants cannot vote in their own battle'
      using errcode = '42501';
  end if;

  -- Vote target must be one of the two participants
  if p_voted_for is distinct from battle.challenger_id
     and p_voted_for is distinct from battle.opponent_id then
    raise exception 'Vote target is not a participant in this battle'
      using errcode = '42501';
  end if;

  -- Duplicate vote is blocked by PRIMARY KEY (battle_id, voter_id).
  -- We surface a friendly error rather than a PK violation.
  if exists (
    select 1 from public.battle_votes
    where battle_id = p_battle_id and voter_id = auth.uid()
  ) then
    raise exception 'You have already voted in this battle'
      using errcode = '42501';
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

revoke execute on function public.cast_battle_vote(uuid, uuid) from public, anon;
grant  execute on function public.cast_battle_vote(uuid, uuid) to authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- P5-6: Monthly credit reset via pg_cron
--
-- The project has cron settings active (cron.launch_active_jobs = on) but
-- pg_cron extension not yet enabled via Supabase dashboard. We attempt to
-- enable it and schedule the job. If the extension is unavailable or the
-- caller lacks superuser, the DO block exits silently — the function still
-- exists and can be called manually or via a future cron enable.
-- ─────────────────────────────────────────────────────────────────────────────

do $$
begin
  -- Enable pg_cron if not already enabled
  if not exists (
    select 1 from pg_extension where extname = 'pg_cron'
  ) then
    begin
      create extension if not exists pg_cron schema cron;
    exception when others then
      -- Extension may require superuser; fail silently
      raise notice 'pg_cron could not be enabled: %', sqlerrm;
      return;
    end;
  end if;

  -- Remove old job if present (idempotent)
  if exists (select 1 from cron.job where jobname = 'monthly-credit-reset') then
    perform cron.unschedule('monthly-credit-reset');
  end if;

  -- Schedule: 00:00 UTC on the 1st of every month
  perform cron.schedule(
    'monthly-credit-reset',
    '0 0 1 * *',
    $job$
      select public.reset_monthly_credits();
    $job$
  );

  raise notice 'monthly-credit-reset cron job scheduled';
exception when others then
  raise notice 'pg_cron scheduling failed: % — run manually when pg_cron is enabled', sqlerrm;
end;
$$;

commit;
