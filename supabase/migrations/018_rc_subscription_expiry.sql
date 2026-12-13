-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Add RC subscription expiry column
-- Migration 018  (runs after 017)
--
-- Adds rc_subscription_expires_at to public.subscriptions.
--
-- This stores the actual subscription expiry timestamp from RevenueCat's
-- expiration_at_ms field. It is used to implement deferred Pro revocation:
--
--   CANCELLATION → user cancels auto-renewal but retains Pro until
--                  rc_subscription_expires_at. Access is not revoked
--                  immediately.
--   EXPIRATION   → subscription has actually expired. Pro is revoked now.
--
-- Without this column, CANCELLATION would either:
--   a) revoke access immediately (incorrect — user paid for the period), or
--   b) leave access permanently (incorrect — no expiry enforcement).
--
-- NOT applied remotely until authorised.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

alter table public.subscriptions
  add column if not exists rc_subscription_expires_at timestamptz default null;

comment on column public.subscriptions.rc_subscription_expires_at is
  'Subscription expiry as reported by RevenueCat (expiration_at_ms). '
  'Pro access is preserved until this timestamp even after a CANCELLATION event.';

commit;
