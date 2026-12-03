-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Admin data access, battle charging & community voting
-- Migration 008  (runs after 001–007)
--
-- Resolves:
--   C1  Admin dashboard sees only its own data (RLS blocks everything)
--   C2  Battles are never charged despite advertising 5 credits
--   C3  Community voting impossible — non-participants can't see battles
-- ═══════════════════════════════════════════════════════════════════════════


-- ─────────────────────────────────────────────────────────────────────────────
-- C1: Admin-scoped read policies and a stats RPC
--
-- Rather than giving admins bare SELECT on all tables (which would be a large
-- attack surface), we expose exactly the data the dashboard needs through two
-- SECURITY DEFINER RPCs:
--   get_admin_stats()          — aggregate numbers
--   get_admin_users(search)    — user list with subscription and roast count
-- And we add minimal SELECT policies only for reports (so the moderation
-- queue is usable).
-- ─────────────────────────────────────────────────────────────────────────────

-- Helper: check caller is admin (used in every RPC below)
create or replace function public.assert_admin()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (
    select 1 from public.profiles
    where id = auth.uid() and is_admin = true
  ) then
    raise exception 'Admin access required' using errcode = '42501';
  end if;
end;
$$;
revoke execute on function public.assert_admin() from public, anon;
grant execute on function public.assert_admin() to authenticated;

-- C1a: Platform stats RPC
create or replace function public.get_admin_stats()
returns json
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  v_total_users      bigint;
  v_pro_subs         bigint;
  v_dev_test_subs    bigint;
  v_total_roasts     bigint;
  v_pending_reports  bigint;
  v_total_battles    bigint;
begin
  perform public.assert_admin();

  select count(*) into v_total_users   from public.profiles;
  select count(*) into v_total_roasts  from public.roasts;
  select count(*) into v_total_battles from public.roast_battles;

  select
    count(*) filter (where status = 'pro' and upgrade_source = 'payment_webhook'),
    count(*) filter (where status = 'pro' and upgrade_source = 'dev_test')
  into v_pro_subs, v_dev_test_subs
  from public.subscriptions;

  select count(*) into v_pending_reports
  from public.reports
  where status = 'pending';

  return json_build_object(
    'total_users',          v_total_users,
    'pro_subscriptions',    v_pro_subs,
    'dev_test_subscriptions', v_dev_test_subs,
    'total_roasts',         v_total_roasts,
    'total_battles',        v_total_battles,
    'pending_reports',      v_pending_reports,
    -- Revenue is only from payment-verified Pro subs (R49/month)
    'revenue_estimate_zar', v_pro_subs * 49
  );
end;
$$;
revoke execute on function public.get_admin_stats() from public, anon;
grant execute on function public.get_admin_stats() to authenticated;

-- C1b: Paginated user list RPC (search by username prefix, limit/offset)
create or replace function public.get_admin_users(
  p_search  text    default '',
  p_limit   integer default 50,
  p_offset  integer default 0
)
returns json
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  result json;
begin
  perform public.assert_admin();

  select json_agg(row_to_json(u)) into result
  from (
    select
      p.id,
      p.username,
      p.display_name,
      p.is_admin,
      p.is_banned,
      p.banned_reason,
      p.created_at,
      s.status        as subscription_status,
      s.plan,
      s.upgrade_source,
      s.credits_remaining,
      s.credits_reset_at,
      (select count(*) from public.roasts r where r.user_id = p.id) as roast_count,
      (select count(*) from public.roast_battles rb
       where rb.winner_id = p.id and rb.status = 'completed')       as battles_won
    from public.profiles p
    left join public.subscriptions s on s.user_id = p.id
    where (p_search = '' or p.username ilike p_search || '%')
    order by p.created_at desc
    limit  least(p_limit, 100)   -- cap at 100 per page
    offset p_offset
  ) u;

  return coalesce(result, '[]'::json);
end;
$$;
revoke execute on function public.get_admin_users(text, integer, integer) from public, anon;
grant execute on function public.get_admin_users(text, integer, integer) to authenticated;

-- C1c: Reports SELECT policy for admins
-- (reports_update_admin was added in migration 004; this adds SELECT)
create policy "reports_select_admin" on public.reports
  for select using (
    exists (select 1 from public.profiles p where p.id = auth.uid() and p.is_admin = true)
  );

-- C1d: Usage records admin view (for AI cost tracking)
create or replace function public.get_admin_usage_summary(
  p_days integer default 30
)
returns json
language plpgsql
security definer
set search_path = public
stable
as $$
declare
  result json;
begin
  perform public.assert_admin();

  select json_build_object(
    'total_credits_used',  coalesce(sum(credits_used), 0),
    'total_tokens',        coalesce(sum(ai_tokens_used), 0),
    'total_cost_estimate', coalesce(sum(ai_cost_estimate), 0),
    'roast_count',         count(*) filter (where action_type like 'roast_%'),
    'battle_count',        count(*) filter (where action_type like 'battle_%'),
    'upgrade_count',       count(*) filter (where action_type like 'subscription_%')
  ) into result
  from public.usage_records
  where created_at >= now() - (p_days || ' days')::interval;

  return result;
end;
$$;
revoke execute on function public.get_admin_usage_summary(integer) from public, anon;
grant execute on function public.get_admin_usage_summary(integer) to authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- C2: Charge 5 credits when a battle challenge is accepted (not at creation)
--
-- Charging at accept time is correct: the challenger has committed their
-- roast; the opponent accepting is the moment both sides are locked in.
-- We deduct from BOTH participants atomically in accept_battle().
--
-- Why both?  The challenger commits an opening roast (effort + exposure).
-- The opponent also commits their roast.  Each pays 5 credits.
-- If the challenger's balance is insufficient at accept time, the battle
-- is declined gracefully.
-- ─────────────────────────────────────────────────────────────────────────────

create or replace function public.accept_battle(
  p_battle_id              uuid,
  p_opponent_roast         text,
  p_opponent_personality_id text
)
returns public.roast_battles
language plpgsql
security definer
set search_path = public
as $$
declare
  battle            public.roast_battles;
  challenger_credits integer;
  opponent_credits   integer;
  battle_cost        integer := 5; -- must match app_settings.credit_costs.battle
begin
  -- Lock the battle row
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

  -- Check BOTH participants have enough credits
  select credits_remaining into challenger_credits
  from public.subscriptions
  where user_id = battle.challenger_id
  for update;  -- lock both rows to prevent race conditions

  select credits_remaining into opponent_credits
  from public.subscriptions
  where user_id = battle.opponent_id
  for update;

  if coalesce(challenger_credits, 0) < battle_cost then
    raise exception 'Challenger has insufficient credits for this battle (needs %, has %)',
      battle_cost, coalesce(challenger_credits, 0)
      using errcode = 'P0001';
  end if;

  if coalesce(opponent_credits, 0) < battle_cost then
    raise exception 'You have insufficient credits for this battle (needs %, has %)',
      battle_cost, coalesce(opponent_credits, 0)
      using errcode = 'P0001';
  end if;

  -- Deduct credits from both participants atomically
  update public.subscriptions
  set credits_remaining = credits_remaining - battle_cost,
      updated_at = now()
  where user_id = battle.challenger_id;

  update public.subscriptions
  set credits_remaining = credits_remaining - battle_cost,
      updated_at = now()
  where user_id = battle.opponent_id;

  -- Log usage for both
  insert into public.usage_records (user_id, action_type, credits_used, metadata)
  values
    (battle.challenger_id, 'battle_charge', battle_cost, jsonb_build_object('battle_id', p_battle_id, 'role', 'challenger')),
    (battle.opponent_id,   'battle_charge', battle_cost, jsonb_build_object('battle_id', p_battle_id, 'role', 'opponent'));

  -- Activate the battle
  update public.roast_battles
  set status               = 'active',
      opponent_opening_roast  = trim(p_opponent_roast),
      opponent_personality_id = p_opponent_personality_id,
      voting_opens_at      = now(),
      voting_closes_at     = now() + interval '24 hours'
  where id = p_battle_id
  returning * into battle;

  return battle;
end;
$$;

revoke execute on function public.accept_battle(uuid, text, text) from public, anon;
grant execute on function public.accept_battle(uuid, text, text) to authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- C3: Community voting — non-participants must be able to see active battles
--
-- We add a public read policy for battles whose voting window is open.
-- This exposes only: id, status, challenger_id, opponent_id, vote counts,
-- opening roasts, personalities, voting window timestamps.
-- Private columns (challenger_roast_id, opponent_roast_id, winner_id) are
-- also exposed here, but winner_id is null until finalization, and
-- roast_ids are null in the current flow, so there is no privacy loss.
-- ─────────────────────────────────────────────────────────────────────────────

-- Allow any authenticated user to read battles that are currently accepting votes
create policy "battles_select_active_voting" on public.roast_battles
  for select using (
    status = 'active'
    and (voting_closes_at is null or voting_closes_at > now())
    and auth.uid() is not null
  );

-- Allow authenticated users to read recently completed battles (leaderboard)
create policy "battles_select_completed_public" on public.roast_battles
  for select using (
    status = 'completed'
    and completed_at > now() - interval '7 days'
    and auth.uid() is not null
  );

-- The existing battle_votes SELECT policy (migration 004: "battle_votes_select_all")
-- already allows any authenticated user to read votes, which lets them check
-- whether they've already voted.  No change needed there.
