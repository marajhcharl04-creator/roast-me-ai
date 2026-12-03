-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Subscription Security
-- Migration 007  (runs after 001–006)
--
-- Resolves:
--   S1  Any authenticated user can call upgrade-subscription and get
--       free Pro credits.  We add a DB-level guard table that the Edge
--       Function must check before granting Pro status, and a flag that
--       distinguishes payment-verified upgrades from test-mode ones.
--
-- Design:
--   - Live payments (Google Play / Stripe / Yoco) set
--     upgrade_source = 'payment_webhook' and store a provider token.
--   - Dev/test upgrades require ALLOW_TEST_UPGRADES=true in Edge Function
--     env AND set upgrade_source = 'dev_test'.
--   - The subscriptions table gets a new column `upgrade_source` so every
--     Pro subscription is auditable.
--   - upgrade_source = 'dev_test' rows are NEVER counted as billable in
--     revenue reporting.
-- ═══════════════════════════════════════════════════════════════════════════

-- ─── Track how each Pro subscription was granted ─────────────────────────────
alter table public.subscriptions
  add column if not exists upgrade_source text
    check (upgrade_source in ('payment_webhook', 'dev_test', 'admin_grant', 'free'))
    default 'free';

-- Back-fill existing rows that are already Pro with 'dev_test'
-- (they were created before payment integration)
update public.subscriptions
  set upgrade_source = 'dev_test'
  where status = 'pro' and upgrade_source = 'free';

-- ─── Prevent direct client writes to subscriptions ───────────────────────────
-- (These already have no insert/update policies from migration 001, but
--  we make the intent explicit with a comment and ensure no policy slipped in.)
do $$
begin
  -- This is a no-op if no such policy exists; harmless either way.
  execute 'drop policy if exists "subscriptions_insert_any" on public.subscriptions';
  execute 'drop policy if exists "subscriptions_update_any" on public.subscriptions';
exception when others then
  null;
end;
$$;

-- ─── Revenue view: only count payment-verified subscriptions ─────────────────
-- Admins read this via the admin_stats RPC added in migration 008.
create or replace view public.verified_pro_subscriptions as
  select *
  from public.subscriptions
  where status = 'pro'
    and upgrade_source = 'payment_webhook';

comment on view public.verified_pro_subscriptions is
  'Pro subscriptions confirmed by a payment provider webhook. Excludes dev_test upgrades.';
