-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Free Tier Credit Fix
-- Migration 009  (runs after 001–008)
--
-- Resolves C5: starter credits (5) were too few to cover the advertised
-- free tier of 2 photo roasts (10 each) + 1 text roast (3) = 23 credits.
-- Free users could only ever do 1 text roast before being permanently stuck.
--
-- Fix:
--   - Raise get_initial_credits() from 5 to 25.
--   - 25 covers exactly 2 photo roasts + 1 text roast with 2 credits spare.
--   - Existing free users with ≤ 5 credits are topped up to 25 so they
--     are not worse off than a new user.
--   - Existing free users with > 5 credits are left unchanged (they may
--     have received credits from a previous test; don't take them away).
--   - Pro users are not affected.
--   - app_settings.free_limits updated to match.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── 1. Update the function used by the signup trigger ───────────────────────
create or replace function public.get_initial_credits()
returns integer language sql immutable as $$
  select 25;
$$;

-- ─── 2. Top up existing free users who are stuck on ≤ 5 credits ─────────────
-- Only free-status subscriptions; Pro users are excluded.
update public.subscriptions
set credits_remaining = 25,
    updated_at = now()
where status = 'free'
  and credits_remaining <= 5;

-- ─── 3. Update app_settings for consistency ──────────────────────────────────
update public.app_settings
set value = '{"photo_roasts": 2, "text_roasts": 1, "starter_credits": 25}',
    updated_at = now()
where key = 'free_limits';
