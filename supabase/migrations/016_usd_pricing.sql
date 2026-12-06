-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Switch revenue estimate to USD
-- Migration 016  (runs after 015)
--
-- Changes:
--   1. get_admin_stats() — rename revenue_estimate_zar → revenue_estimate_usd
--      and use $5.99 per Pro subscription instead of R49.
--   2. app_settings 'pricing' row — update currency from ZAR to USD.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─── 1. Update get_admin_stats to return USD estimate ────────────────────────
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
  pro_price_usd      numeric := 5.99;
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
    'total_users',              v_total_users,
    'pro_subscriptions',        v_pro_subs,
    'dev_test_subscriptions',   v_dev_test_subs,
    'total_roasts',             v_total_roasts,
    'total_battles',            v_total_battles,
    'pending_reports',          v_pending_reports,
    -- Revenue is only from payment-verified Pro subs at $5.99/month USD
    'revenue_estimate_usd',     round(v_pro_subs * pro_price_usd, 2)
  );
end;
$$;

-- ─── 2. Update app_settings pricing row ──────────────────────────────────────
update public.app_settings
set value      = '{"pro_monthly_usd": 5.99, "currency": "USD"}',
    updated_at = now()
where key = 'pricing';

commit;
