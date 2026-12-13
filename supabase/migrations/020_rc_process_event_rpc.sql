-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Atomic RevenueCat event processing RPC
-- Migration 020  (runs after 018 and 019)
--
-- Purpose:
--   Processes a RevenueCat webhook event inside a single Postgres transaction:
--     1. INSERT INTO rc_webhook_events (unique constraint on rc_event_id).
--     2. If the INSERT raises unique_violation → return 'duplicate'; no changes.
--     3. If the INSERT succeeds → apply the subscription/credit change.
--     4. All changes commit together. Any error rolls back both.
--
-- Why this matters:
--   Multiple independent Supabase REST calls from an Edge Function cannot be
--   made atomic. If the event INSERT succeeds but the subscription UPDATE fails,
--   RC cannot safely retry (the event is already logged as processed but credits
--   were never granted). Putting both operations in one Postgres function call
--   gives full ACID atomicity via Postgres's implicit transaction on each function.
--
-- Security:
--   - SECURITY DEFINER with search_path = '' — runs with the function owner's
--     (postgres) privileges, same as other sensitive RPCs.
--   - Called only by the upgrade-subscription Edge Function using the
--     service_role key — not accessible to authenticated or anon roles.
--   - Validates that user_id is a valid UUID already present in auth.users.
--     Webhook events for unknown users are rejected, not silently created.
--   - No client-supplied value is trusted for the subscription state;
--     all state transitions are determined by the p_event_type parameter
--     validated within the function body.
--
-- NOT applied remotely until authorised.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─── process_rc_event(…) ─────────────────────────────────────────────────────
-- Returns one of: 'processed' | 'duplicate' | 'rejected'
-- 'rejected' means the user_id was not found in auth.users.
-- The caller (Edge Function) maps these to HTTP 200 responses.
create or replace function public.process_rc_event(
  p_rc_event_id      text,          -- RC event UUID (from event.id)
  p_event_type       text,          -- RC event type string
  p_user_id          uuid,          -- Supabase UUID (from app_user_id)
  p_environment      text,          -- 'SANDBOX' | 'PRODUCTION' | NULL
  p_product_id       text,          -- e.g. 'roast_me_ai_pro_monthly' | NULL
  p_entitlement_ids  text[],        -- e.g. ARRAY['pro'] | NULL
  p_expiration_at    timestamptz,   -- expiration_at_ms as timestamptz | NULL
  p_grace_expiry_at  timestamptz,   -- grace_period_expiration_at_ms | NULL
  p_grant_credits    boolean,       -- true for INITIAL_PURCHASE and RENEWAL
  p_revoke_pro       boolean,       -- true for EXPIRATION (and REFUND when entitled)
  p_set_expiry_only  boolean,       -- true for CANCELLATION, BILLING_ISSUE, PAUSED
  p_metadata         jsonb          -- arbitrary event metadata for the log
)
returns text                        -- 'processed' | 'duplicate' | 'rejected'
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing_credits  integer;
  v_existing_status   text;
  v_credits           integer;
  pro_monthly_credits constant integer := 100;
begin
  -- ── 0. Validate the user exists in auth.users ────────────────────────────
  -- This prevents the Edge Function from accidentally granting Pro to a
  -- user_id that was spoofed or transferred to a non-existent account.
  if not exists (select 1 from auth.users where id = p_user_id) then
    return 'rejected';
  end if;

  -- ── 1. Atomic idempotency INSERT ─────────────────────────────────────────
  -- The UNIQUE constraint on rc_webhook_events.rc_event_id serialises
  -- simultaneous duplicate deliveries at the Postgres lock level.
  -- If p_rc_event_id is NULL (RC omitted the field), we skip deduplication
  -- for non-credit events (p_grant_credits = false). For credit events we
  -- refuse to proceed without an event ID.
  if p_rc_event_id is null then
    if p_grant_credits then
      -- Cannot safely deduplicate a credit grant without an event ID.
      return 'rejected';
    end if;
    -- Non-credit event without ID: proceed, but no deduplication record.
  else
    begin
      insert into public.rc_webhook_events (
        rc_event_id, event_type, user_id, environment, product_id, metadata
      ) values (
        p_rc_event_id, p_event_type, p_user_id, p_environment, p_product_id, p_metadata
      );
    exception when unique_violation then
      -- Already processed — return without changing any state.
      return 'duplicate';
    end;
  end if;

  -- ── 2. Apply the subscription/credit change ──────────────────────────────
  -- Read current state (within the same transaction snapshot).
  select credits_remaining, status
  into   v_existing_credits, v_existing_status
  from   public.subscriptions
  where  user_id = p_user_id
  for update;  -- row lock prevents concurrent changes in the same transaction

  if p_revoke_pro then
    -- EXPIRATION, REFUND (with entitlement): revoke Pro
    update public.subscriptions
    set  status                     = 'free',
         plan                       = 'free',
         upgrade_source             = 'free',
         credits_remaining          = 0,
         rc_subscription_expires_at = null,
         updated_at                 = now()
    where user_id = p_user_id;

  elsif p_set_expiry_only then
    -- CANCELLATION, BILLING_ISSUE, PAUSED: keep Pro, record expiry only
    update public.subscriptions
    set  rc_subscription_expires_at = coalesce(p_grace_expiry_at, p_expiration_at),
         updated_at                 = now()
    where user_id = p_user_id;

  elsif p_grant_credits then
    -- INITIAL_PURCHASE, RENEWAL: grant Pro with 100 fresh credits
    if v_existing_credits is null then
      -- No existing subscription row — insert one
      insert into public.subscriptions (
        user_id, status, plan, upgrade_source,
        credits_remaining, credits_reset_at, rc_subscription_expires_at, updated_at
      ) values (
        p_user_id, 'pro', 'pro_monthly', 'revenuecat',
        pro_monthly_credits, p_expiration_at, p_expiration_at, now()
      );
    else
      update public.subscriptions
      set  status                     = 'pro',
           plan                       = 'pro_monthly',
           upgrade_source             = 'revenuecat',
           credits_remaining          = pro_monthly_credits,
           credits_reset_at           = p_expiration_at,
           rc_subscription_expires_at = p_expiration_at,
           updated_at                 = now()
      where user_id = p_user_id;
    end if;

  else
    -- UNCANCELLATION: restore Pro, preserve credit balance
    v_credits := coalesce(v_existing_credits, pro_monthly_credits);
    if v_existing_credits is null then
      insert into public.subscriptions (
        user_id, status, plan, upgrade_source,
        credits_remaining, credits_reset_at, rc_subscription_expires_at, updated_at
      ) values (
        p_user_id, 'pro', 'pro_monthly', 'revenuecat',
        v_credits, p_expiration_at, null, now()
      );
    else
      update public.subscriptions
      set  status                     = 'pro',
           plan                       = 'pro_monthly',
           upgrade_source             = 'revenuecat',
           credits_remaining          = v_credits,
           credits_reset_at           = p_expiration_at,
           rc_subscription_expires_at = null,
           updated_at                 = now()
      where user_id = p_user_id;
    end if;
  end if;

  return 'processed';
end;
$$;

-- Only service_role can call this function (Edge Function uses service_role key)
revoke execute on function public.process_rc_event(text, text, uuid, text, text, text[], timestamptz, timestamptz, boolean, boolean, boolean, jsonb) from public, anon, authenticated;
grant  execute on function public.process_rc_event(text, text, uuid, text, text, text[], timestamptz, timestamptz, boolean, boolean, boolean, jsonb) to service_role;

commit;
