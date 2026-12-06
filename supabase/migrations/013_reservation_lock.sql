-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Reservation quota advisory lock
-- Migration 013  (runs after 012)
--
-- PROBLEM (S8 sub-concern B, concurrency)
--   request_upload_slot() counts existing reservations and inserts a new one
--   under READ COMMITTED. Two concurrent requests for the same user can both
--   read the same count (below the limit) and both insert, exceeding quota.
--
-- FIX
--   Acquire a transaction-level advisory lock keyed on the user, before the
--   quota COUNT(*) query, so concurrent request_upload_slot() calls for the
--   same user serialize. The two-int form is used:
--     classid := hashtext(user_id::text)
--     objid   := hashtext(user_id::text || '_quota')
--   The '_quota' salt makes the two 32-bit components statistically
--   independent, giving a combined 64-bit keyspace. False sharing between
--   distinct users is ~1/2^64 per pair; the failure mode of a collision is
--   over-serialization (latency), never quota under-counting.
--
--   pg_advisory_xact_lock is released automatically at transaction end, so
--   there is no unlock path to leak.
--
-- NO OTHER CHANGES: tables, policies, triggers, other functions and app code
-- are untouched. Existing ACL entries survive CREATE OR REPLACE; the explicit
-- REVOKE/GRANT statements below only touch PUBLIC/anon and authenticated.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

create or replace function public.request_upload_slot(p_filename text)
returns json                              -- returns {reservation_id, path}
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id       uuid    := auth.uid();
  v_month_start   timestamptz := date_trunc('month', now() at time zone 'UTC') at time zone 'UTC';
  v_month_end     timestamptz := v_month_start + interval '1 month';
  v_monthly_limit integer;
  v_used_count    integer;
  v_reservation   uuid    := gen_random_uuid();
  v_path          text;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Validate the filename: must not be empty, must not contain '/' or '..'
  if p_filename is null
     or p_filename = ''
     or p_filename like '%/%'
     or p_filename like '%..%' then
    raise exception 'Invalid filename' using errcode = '42501';
  end if;

  -- Serialize concurrent quota checks for this user (S8 sub-concern B).
  -- Two-int advisory lock; released automatically at COMMIT/ROLLBACK.
  perform pg_advisory_xact_lock(
    hashtext(v_user_id::text),
    hashtext(v_user_id::text || '_quota')
  );

  -- Build the full path using the generated reservation UUID as the second segment.
  v_path := v_user_id::text || '/' || v_reservation::text || '/' || p_filename;

  -- Derive monthly limit from subscription status.
  select case when status = 'pro' then 12 else 3 end
  into   v_monthly_limit
  from   public.subscriptions
  where  user_id = v_user_id;

  if v_monthly_limit is null then
    v_monthly_limit := 3;
  end if;

  -- Count quota-consuming reservations for this calendar month:
  -- confirmed rows + non-expired unconfirmed rows.
  -- Expired unconfirmed rows = abandoned uploads, do not count.
  select count(*)
  into   v_used_count
  from   public.upload_reservations
  where  user_id   = v_user_id
    and  created_at >= v_month_start
    and  created_at <  v_month_end
    and  (confirmed = true or expires_at > now());

  if v_used_count >= v_monthly_limit then
    raise exception 'Monthly upload quota exhausted (% of % used)',
      v_used_count, v_monthly_limit
      using errcode = 'P0002';
  end if;

  -- Insert the reservation with the correctly constructed path.
  insert into public.upload_reservations (id, user_id, path, expires_at, confirmed)
  values (v_reservation, v_user_id, v_path, now() + interval '10 minutes', false);

  -- Return both the reservation ID and the full upload path.
  return json_build_object(
    'reservation_id', v_reservation,
    'path', v_path
  );
end;
$$;

revoke execute on function public.request_upload_slot(text) from public, anon;
grant  execute on function public.request_upload_slot(text) to authenticated;

commit;
