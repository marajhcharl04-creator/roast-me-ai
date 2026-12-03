-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Critical Security Fixes
-- Migration 006  (runs after 001–005)
--
-- Resolves:
--   S2  Users can set their own is_admin / is_banned
--   S3  deduct_credits / finalize_battle / reset_monthly_credits callable by anon
--   S4  battles_update_participant lets participants forge votes and winner
--   S5  roast-generator downloads any image_path regardless of ownership
--       (DB side: add a constraint — the full fix is in the Edge Function)
-- ═══════════════════════════════════════════════════════════════════════════


-- ─────────────────────────────────────────────────────────────────────────────
-- S2: Protect privileged profile columns from self-modification
--
-- Postgres RLS cannot restrict individual columns; a BEFORE UPDATE trigger
-- is the right tool.  We drop the existing unconstrained update policy and
-- replace it with a column-safe trigger.
-- ─────────────────────────────────────────────────────────────────────────────

-- 1. Trigger function: raise if a non-admin attempts to change is_admin or
--    is_banned on their own row.  Admins may change these on any row (the
--    profiles_update_admin policy from migration 005 controls that path).
create or replace function public.guard_privileged_profile_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  caller_is_admin boolean;
begin
  -- Fetch the caller's current admin flag using the JWT uid.
  -- We read directly (security definer) so this cannot be spoofed.
  select is_admin into caller_is_admin
  from public.profiles
  where id = auth.uid();

  -- Any attempt to change is_admin or is_banned by a non-admin is blocked.
  if (new.is_admin is distinct from old.is_admin or
      new.is_banned is distinct from old.is_banned or
      new.banned_reason is distinct from old.banned_reason)
     and coalesce(caller_is_admin, false) = false
  then
    raise exception 'Insufficient privilege to modify is_admin or is_banned'
      using errcode = '42501';  -- insufficient_privilege
  end if;

  return new;
end;
$$;

-- 2. Attach the trigger BEFORE every UPDATE on profiles.
drop trigger if exists trg_guard_privileged_profile_columns on public.profiles;
create trigger trg_guard_privileged_profile_columns
  before update on public.profiles
  for each row
  execute function public.guard_privileged_profile_columns();

-- 3. Tighten the INSERT policy the same way: users cannot insert a row
--    with is_admin = true (the trigger above only guards UPDATE, but a fresh
--    INSERT via the policy is the other vector).
drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert with check (
    auth.uid() = id
    and is_admin = false
    and is_banned = false
  );

-- Note: handle_new_user() runs as SECURITY DEFINER and inserts with the
-- default is_admin = false, so this does not break signup.


-- ─────────────────────────────────────────────────────────────────────────────
-- S3: Revoke dangerous RPCs from PUBLIC / anon
--
-- Migration 003 did:  REVOKE EXECUTE ... FROM authenticated
-- That does NOT remove the implicit PUBLIC grant that every function starts
-- with.  We must also revoke from PUBLIC (which covers anon).
-- ─────────────────────────────────────────────────────────────────────────────

revoke execute on function public.deduct_credits(uuid, integer) from public, anon;
revoke execute on function public.reset_monthly_credits() from public, anon;

-- Migration 004 granted accept/decline/vote to authenticated but never
-- revoked from public:
revoke execute on function public.finalize_battle(uuid) from public, anon;

-- Also add defensive runtime guards inside the functions so they fail safely
-- even if the grant situation changes in a future migration.
create or replace function public.deduct_credits(p_user_id uuid, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_balance integer;
begin
  -- Refuse any direct call that is not coming from service_role.
  -- service_role bypasses RLS; authenticated role does not.
  -- We detect service_role via current_setting.
  if current_setting('role', true) <> 'service_role' then
    raise exception 'deduct_credits may only be called by the service role'
      using errcode = '42501';
  end if;

  if p_amount < 0 then
    raise exception 'Credit amount must be non-negative';
  end if;

  update public.subscriptions
  set credits_remaining = credits_remaining - p_amount,
      updated_at = now()
  where user_id = p_user_id
  returning credits_remaining into new_balance;

  if new_balance is null then
    raise exception 'No subscription record found for user %', p_user_id;
  end if;

  if new_balance < 0 then
    raise exception 'Insufficient credits: attempted to deduct %, balance is %',
      p_amount, new_balance + p_amount
    using errcode = 'P0001';
  end if;

  return new_balance;
end;
$$;

-- Keep the existing grant to authenticated for get_user_credits (read-only,
-- safe); the deduction functions stay service_role only.
revoke execute on function public.deduct_credits(uuid, integer) from authenticated;
revoke execute on function public.reset_monthly_credits() from authenticated;

create or replace function public.reset_monthly_credits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_count integer;
begin
  if current_setting('role', true) <> 'service_role' then
    raise exception 'reset_monthly_credits may only be called by the service role'
      using errcode = '42501';
  end if;

  update public.subscriptions
  set credits_remaining = 100,
      credits_reset_at = now() + interval '1 month',
      updated_at = now()
  where status = 'pro'
    and (credits_reset_at is null or credits_reset_at <= now());

  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;

-- finalize_battle: service_role only
create or replace function public.finalize_battle(p_battle_id uuid)
returns public.roast_battles
language plpgsql
security definer
set search_path = public
as $$
declare
  battle public.roast_battles;
begin
  if current_setting('role', true) <> 'service_role' then
    raise exception 'finalize_battle may only be called by the service role'
      using errcode = '42501';
  end if;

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

-- Ensure grants are correct after recreating the functions
grant execute on function public.accept_battle(uuid, text, text) to authenticated;
grant execute on function public.decline_battle(uuid) to authenticated;
grant execute on function public.cast_battle_vote(uuid, uuid) to authenticated;
grant execute on function public.get_user_credits(uuid) to authenticated;
revoke execute on function public.finalize_battle(uuid) from public, anon, authenticated;


-- ─────────────────────────────────────────────────────────────────────────────
-- S4: Drop the over-broad battles_update_participant policy
--
-- All legitimate battle state changes go through SECURITY DEFINER RPCs
-- (accept_battle, decline_battle, cast_battle_vote, finalize_battle).
-- No direct UPDATE by a participant is ever needed or safe.
-- ─────────────────────────────────────────────────────────────────────────────

drop policy if exists "battles_update_participant" on public.roast_battles;

-- Confirm no other update policy remains for clients
-- (service_role bypasses RLS so admin/cron paths still work).


-- ─────────────────────────────────────────────────────────────────────────────
-- S5 (DB side): Add a CHECK constraint ensuring image_path always lives under
-- the owning user's folder.  The Edge Function check is the primary guard;
-- this is a defence-in-depth backstop.
-- ─────────────────────────────────────────────────────────────────────────────

-- We cannot reference auth.uid() in a CHECK constraint (it only runs at
-- INSERT/UPDATE time and is not available in check expressions on the table
-- definition).  Instead we enforce it via a trigger, which CAN inspect
-- auth.uid() when called from an authenticated session.

create or replace function public.guard_image_path_ownership()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Only validate when image_path is set and the caller is an authenticated
  -- user (not service_role, which may set paths on behalf of users).
  if new.image_path is not null
     and current_setting('role', true) <> 'service_role'
  then
    -- Path must start with <user_id>/  and must not contain path traversal
    if new.image_path not like (new.user_id::text || '/%')
       or new.image_path like '%..%'
       or new.image_path like '/%'
    then
      raise exception 'image_path must be within the owner user folder'
        using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_image_path_ownership on public.roasts;
create trigger trg_guard_image_path_ownership
  before insert or update on public.roasts
  for each row
  execute function public.guard_image_path_ownership();
