-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Atomic RevenueCat event idempotency
-- Migration 019  (runs after 018)
--
-- Problem:
--   The check-then-insert idempotency pattern in the upgrade-subscription
--   Edge Function is not safe under simultaneous duplicate webhook deliveries:
--
--     Delivery 1: SELECT → not found → INSERT credits
--     Delivery 2: SELECT → not found (races past Delivery 1) → INSERT credits
--   Result: credits granted twice.
--
-- Fix:
--   Add a dedicated rc_webhook_events table with a UNIQUE constraint on the
--   RevenueCat event ID. The Edge Function inserts the event record inside the
--   same logical operation as the subscription change. If two simultaneous
--   deliveries attempt to insert the same event ID, the second fails with a
--   unique_violation, which the function interprets as a duplicate and returns
--   200 without changing credits.
--
--   This converts the check-then-insert race into an atomic INSERT OR CONFLICT
--   operation at the database level, which Postgres serializes correctly.
--
-- NOT applied remotely until authorised.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- ─── RevenueCat webhook event log ────────────────────────────────────────────
create table if not exists public.rc_webhook_events (
  id              uuid primary key default gen_random_uuid(),
  rc_event_id     text not null,          -- RevenueCat event UUID (event.id)
  event_type      text not null,
  user_id         uuid not null references auth.users(id) on delete cascade,
  environment     text,                   -- 'SANDBOX' | 'PRODUCTION'
  product_id      text,
  processed_at    timestamptz not null default now(),
  metadata        jsonb
);

-- The unique constraint makes simultaneous duplicate deliveries atomic:
-- the second INSERT raises unique_violation, never updates credits.
create unique index if not exists rc_webhook_events_rc_event_id_idx
  on public.rc_webhook_events (rc_event_id);

-- Index for user-based lookups
create index if not exists rc_webhook_events_user_id_idx
  on public.rc_webhook_events (user_id);

-- RLS: service_role only — never readable by the client
alter table public.rc_webhook_events enable row level security;
-- No SELECT/INSERT/UPDATE/DELETE policies → only service_role (bypasses RLS) can access.
-- Clients cannot read, insert or enumerate webhook events.

comment on table public.rc_webhook_events is
  'Deduplication log for RevenueCat webhook events. '
  'The unique constraint on rc_event_id makes simultaneous duplicate deliveries safe.';

commit;
