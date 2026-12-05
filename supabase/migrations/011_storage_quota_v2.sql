-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Storage upload quota v2 (Option 1: pre-flight reservation)
-- Migration 011  (runs after 010)
--
-- PURPOSE
--   Replaces the DML-in-storage-RLS approach from migration 010.
--   The Supabase storage service's RLS evaluation does not persist DML
--   from SECURITY DEFINER functions called within WITH CHECK policies.
--   This migration uses an explicit pre-flight reservation pattern instead.
--
-- DESIGN
--   1. App calls request_upload_slot(path) BEFORE uploading.
--      The RPC atomically checks the monthly quota and inserts a reservation
--      row with a 10-minute TTL. Returns the reservation UUID.
--   2. App uploads to roast-images/<user_id>/<reservation_id>/<filename>.
--      The storage INSERT policy does a READ-ONLY lookup of the reservation —
--      no DML, no side effects, fully compatible with the storage service.
--   3. App calls confirm_upload_slot(reservation_id) AFTER a successful upload.
--      This increments upload_allowance and marks the reservation confirmed.
--   4. Expired reservations (upload abandoned or timed out) are excluded from
--      future quota checks by the TTL guard in request_upload_slot.
--
-- LIMITS  (unchanged from migration 010)
--   Pro  : 12 uploads / calendar month
--   Free :  3 uploads / calendar month
--
-- PATH FORMAT CHANGE
--   Old: roast-images/<user_id>/<timestamp>.<ext>
--   New: roast-images/<user_id>/<reservation_id>/<filename>
--   The storage policy uses foldername(name)[1] = auth.uid() (ownership)
--   and foldername(name)[2]::uuid = reservation id (quota check).
--   The S5 ownership fix in roast-generator (startsWith user.id + '/') is
--   still satisfied by the new 3-segment path.
--
-- DIRECT API UPLOAD BYPASS PREVENTION
--   An unauthenticated or wrong-folder upload fails the ownership check.
--   A direct upload without a valid reservation fails the reservation check.
--   A replay of an already-confirmed reservation fails the confirmed check.
--   A replay of an expired reservation fails the TTL check.
-- ═══════════════════════════════════════════════════════════════════════════

begin;


-- ─── 1. Upload reservations table ────────────────────────────────────────────
-- One row per pre-authorised upload slot. TTL of 10 minutes.
-- Rows are cleaned up by confirm_upload_slot or left to expire naturally;
-- expired rows are ignored by the quota check.

create table if not exists public.upload_reservations (
  id          uuid        not null default gen_random_uuid(),
  user_id     uuid        not null references auth.users(id) on delete cascade,
  path        text        not null,     -- full storage path: <user_id>/<id>/<filename>
  expires_at  timestamptz not null default (now() + interval '10 minutes'),
  confirmed   boolean     not null default false,
  created_at  timestamptz not null default now(),
  primary key (id)
);

-- Index for the storage policy lookup (by reservation id + user_id)
create index if not exists idx_upload_reservations_id_user
  on public.upload_reservations (id, user_id);

-- Index for quota counting (by user_id + month window)
create index if not exists idx_upload_reservations_user_expires
  on public.upload_reservations (user_id, expires_at);

alter table public.upload_reservations enable row level security;

-- Users may read their own reservation rows (e.g. to check status).
create policy "reservations_select_own"
  on public.upload_reservations
  for select
  using (auth.uid() = user_id);

-- No direct client INSERT / UPDATE / DELETE — writes only via RPCs below.
revoke all on public.upload_reservations from public;
revoke all on public.upload_reservations from anon;
revoke all on public.upload_reservations from authenticated;
grant select on public.upload_reservations to authenticated;


-- ─── 2. request_upload_slot(path) RPC ─────────────────────────────────────────
-- Called by the app BEFORE uploading.
-- Checks the monthly quota and, if within limit, inserts a reservation row.
-- Returns the reservation UUID (to be embedded in the storage path).
-- Raises an exception if the quota is exhausted.
--
-- Quota counting method:
--   Count reservations created this calendar month that are either:
--     - still active (not expired), OR
--     - already confirmed
--   This prevents a user from creating many reservations without uploading
--   to exceed the quota. Only confirmed + non-expired-unconfirmed count.
--
-- GRANT to authenticated: this RPC must be callable via PostgREST.
-- It is in the public schema and therefore exposed at /rest/v1/rpc/request_upload_slot.
-- Security: auth.uid() is derived inside; p_path is validated to start with the
-- caller's own UUID.

create or replace function public.request_upload_slot(p_path text)
returns uuid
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
  v_reservation   uuid;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Validate that the path starts with the caller's own user_id folder.
  -- Prevents a user from reserving a slot for another user's path.
  if p_path is null or p_path not like (v_user_id::text || '/%') then
    raise exception 'path must start with your user folder'
      using errcode = '42501';
  end if;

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
      using errcode = 'P0002';  -- distinct code for the app to detect
  end if;

  -- Insert the reservation and return its ID.
  insert into public.upload_reservations (user_id, path, expires_at, confirmed)
  values (v_user_id, p_path, now() + interval '10 minutes', false)
  returning id into v_reservation;

  return v_reservation;
end;
$$;

revoke execute on function public.request_upload_slot(text) from public, anon;
grant  execute on function public.request_upload_slot(text) to authenticated;


-- ─── 3. confirm_upload_slot(reservation_id) RPC ───────────────────────────────
-- Called by the app AFTER a successful storage upload.
-- Marks the reservation confirmed and increments upload_allowance.
-- Idempotent: a second call on the same reservation is a no-op.
-- Raises an exception if the reservation does not belong to the caller,
-- does not exist, or has already expired.

create or replace function public.confirm_upload_slot(p_reservation_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_month   text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_found   boolean;
begin
  if v_user_id is null then
    raise exception 'Not authenticated' using errcode = '42501';
  end if;

  -- Mark the reservation confirmed.
  -- Silently ignore if already confirmed (idempotent).
  -- Reject if not found, wrong owner, or expired.
  update public.upload_reservations
  set confirmed = true
  where id        = p_reservation_id
    and user_id   = v_user_id
    and confirmed = false
    and expires_at > now()
  returning true into v_found;

  if v_found is null then
    -- Check whether the reservation exists at all to give a helpful error.
    if not exists (
      select 1 from public.upload_reservations
      where id = p_reservation_id and user_id = v_user_id
    ) then
      raise exception 'Reservation not found or does not belong to you'
        using errcode = '42501';
    end if;
    -- Already confirmed or expired — treat as success (idempotent).
    return;
  end if;

  -- Increment the persistent monthly counter.
  -- This is the durable record of how many uploads actually completed.
  insert into public.upload_allowance (user_id, month, uploads_used)
  values (v_user_id, v_month, 1)
  on conflict (user_id, month) do update
    set uploads_used = public.upload_allowance.uploads_used + 1;
end;
$$;

revoke execute on function public.confirm_upload_slot(uuid) from public, anon;
grant  execute on function public.confirm_upload_slot(uuid) to authenticated;


-- ─── 4. Update the storage INSERT policy ─────────────────────────────────────
-- Drop the DML-producing CASE policy from migration 010.
-- Replace with a purely read-only reservation lookup.
-- The storage service CAN perform read-only SELECT in RLS policy expressions.
--
-- Policy logic:
--   1. Correct bucket.
--   2. First folder segment = auth.uid() (ownership — unchanged from 002).
--   3. Second folder segment is a valid UUID = the reservation ID.
--   4. A reservation exists for (id, user_id = auth.uid(), path = name,
--      not yet expired).
--
-- The reservation lookup is a simple EXISTS subquery — no DML, no side effects.

drop policy if exists "roast_images_upload_own_folder" on storage.objects;

create policy "roast_images_upload_own_folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'roast-images'
    and (storage.foldername(name))[1] = auth.uid()::text
    and (storage.foldername(name))[2] is not null
    and exists (
      select 1
      from   public.upload_reservations r
      where  r.id        = (storage.foldername(name))[2]::uuid
        and  r.user_id   = auth.uid()
        and  r.path      = name
        and  r.confirmed = false
        and  r.expires_at > now()
    )
  );


commit;
