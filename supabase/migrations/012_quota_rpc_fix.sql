-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Storage quota RPC path fix
-- Migration 012  (runs after 011)
--
-- PROBLEM
--   Migration 011's request_upload_slot(p_path) accepted the full path from
--   the caller including a placeholder UUID. The reservation was stored with
--   that placeholder path. But the app then built the actual upload path using
--   the returned reservation ID as the second segment, causing a path mismatch
--   between the reservation row and the storage object name.
--
-- FIX
--   Change the RPC signature to request_upload_slot(p_filename text).
--   The caller supplies only the filename (e.g. "timestamp.jpg").
--   The RPC generates the reservation UUID internally, constructs the full path
--   as <user_id>/<reservation_id>/<filename>, stores that as r.path, and
--   returns BOTH the reservation UUID and the full path so the app can upload
--   to the correct path.
--
-- APP CHANGE
--   studio.tsx must pass only the filename to request_upload_slot and use the
--   returned path for the actual storage upload.
-- ═══════════════════════════════════════════════════════════════════════════

begin;

-- Drop the old signature (different argument name and type)
drop function if exists public.request_upload_slot(text);

-- New signature: caller supplies only the filename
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

  -- Build the full path using the generated reservation UUID as the second segment.
  -- This guarantees the stored path exactly matches what the app will upload to.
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
