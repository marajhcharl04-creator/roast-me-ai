-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Fix get_user_credits for service_role caller
-- Migration 021
--
-- Problem:
--   get_user_credits (migration 014) uses `auth.uid() IS NULL` to block anon.
--   The roast-generator Edge Function calls it via adminClient (SERVICE_ROLE_KEY).
--   When PostgREST processes a service-role JWT, auth.uid() returns NULL because
--   the service role key carries no `sub` claim. The guard fires incorrectly,
--   returning 42501 and surfacing as "Not authenticated" in the app.
--
-- Fix:
--   Mirror the pattern from deduct_credits (migration 006):
--     - service_role callers: allow unconditionally (trusted server context).
--     - authenticated callers: require p_user_id = auth.uid() (own credits only).
--     - all others (anon, public): raise 42501.
--   This also closes an information-leak gap from migration 014 where an
--   authenticated user could read any user's credit balance by passing an
--   arbitrary UUID.
--
-- Callers:
--   • supabase/functions/roast-generator/index.ts via adminClient (SERVICE_ROLE_KEY)
--     → role = service_role, auth.uid() = null  → first branch, succeeds
--   • hooks/useSubscription.ts refreshCredits via user session JWT
--     → role = authenticated, auth.uid() = user.id = p_user_id  → second branch, succeeds
--
-- Functions NOT modified: deduct_credits, reset_monthly_credits, all others.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.get_user_credits(p_user_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
stable
as $$
begin
  -- service_role is the trusted server context (Edge Functions, cron jobs).
  -- It carries no sub claim so auth.uid() is null — allow by role instead.
  if current_setting('role', true) = 'service_role' then
    return coalesce(
      (select credits_remaining
         from public.subscriptions
        where user_id = p_user_id),
      0
    );
  end if;

  -- Authenticated users may only read their own credits.
  -- auth.uid() = null  → anon caller → block.
  -- auth.uid() ≠ p_user_id → cross-user read attempt → block.
  if auth.uid() is null or auth.uid() <> p_user_id then
    raise exception 'Not authenticated or insufficient privilege'
      using errcode = '42501';
  end if;

  return coalesce(
    (select credits_remaining
       from public.subscriptions
      where user_id = p_user_id),
    0
  );
end;
$$;

-- Grants unchanged from migration 014.
-- Stated explicitly for idempotence and clarity.
revoke execute on function public.get_user_credits(uuid) from public, anon;
grant  execute on function public.get_user_credits(uuid) to authenticated, service_role;
