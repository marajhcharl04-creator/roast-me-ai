-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Storage upload quota
-- Migration 010  (runs after 001–009)
--
-- PURPOSE
--   Prevents unmetered storage flooding (S8, Sub-concern B).
--   Enforces a rolling calendar-month upload allowance at the Postgres
--   storage INSERT layer, covering all upload paths including direct
--   Supabase Storage API calls that bypass the application.
--
-- LIMITS  (derived from credit system: photo roast = 10 credits)
--   Pro  : 12 uploads / calendar month  (100 ÷ 10 = 10 max + 2 retry buffer)
--   Free :  3 uploads / calendar month  ( 25 ÷ 10 = 2 max  + 1 retry buffer)
--
-- OWNERSHIP
--   The Supabase CLI runs migrations as the postgres role.
--   All objects created here are owned by postgres.
--   SECURITY DEFINER therefore runs as postgres (superuser, table owner).
--   REVOKE statements below restrict client roles only.
--   postgres retains full UPSERT ability on public.upload_allowance
--   regardless of those revocations.
--
-- POSTGREST EXPOSURE
--   Hosted db_schema = "public,graphql_public"
--   (confirmed via Supabase Management API for project gdzqnnvxyhblbvkrdjeh)
--   The "internal" schema is NOT listed — PostgREST does not introspect it.
--   No function in "internal" is reachable via /rest/v1/rpc/.
-- ═══════════════════════════════════════════════════════════════════════════

begin;


-- ─── 1. Internal schema ──────────────────────────────────────────────────────

create schema if not exists internal;

-- USAGE is required so that the storage RLS policy expression (which runs
-- as the "authenticated" role) can resolve objects in this schema.
-- Without USAGE the policy fails: "permission denied for schema internal".
grant usage on schema internal to authenticated;

-- Defensively revoke CREATE from every client role.
-- Does not affect postgres (the schema owner).
revoke create on schema internal from public;
revoke create on schema internal from anon;
revoke create on schema internal from authenticated;


-- ─── 2. Upload allowance table ───────────────────────────────────────────────

create table if not exists public.upload_allowance (
  user_id      uuid    not null references auth.users(id) on delete cascade,
  month        text    not null,
    -- 'YYYY-MM' (UTC calendar month). Quota resets automatically each
    -- new month because a new (user_id, month) pair generates a new row.
  uploads_used integer not null default 0
    check (uploads_used >= 0),
  primary key (user_id, month)
);

alter table public.upload_allowance enable row level security;


-- ─── 3. Table privileges ─────────────────────────────────────────────────────
-- Supabase's project-level defaults grant SELECT / INSERT / UPDATE / DELETE
-- on all public schema tables to authenticated and anon.
-- Override those defaults so clients cannot write to this table directly.
-- postgres (table owner) is unaffected by these revocations.

revoke all on public.upload_allowance from public;
revoke all on public.upload_allowance from anon;
revoke all on public.upload_allowance from authenticated;

-- Re-grant SELECT only. The RLS policy below restricts to own rows.
grant select on public.upload_allowance to authenticated;


-- ─── 4. RLS policy on upload_allowance ───────────────────────────────────────
-- Users may SELECT only their own allowance records.
-- No INSERT / UPDATE / DELETE policies are defined. Combined with the
-- REVOKE above, direct writes are blocked at both privilege and RLS layers
-- (defence in depth: two independent blocking mechanisms).

create policy "allowance_select_own"
  on public.upload_allowance
  for select
  using (auth.uid() = user_id);


-- ─── 5. Quota enforcement function ───────────────────────────────────────────
--
-- Schema:          internal — absent from PostgREST db_schema, not RPC-accessible.
--
-- Arguments:       none — auth.uid() and subscription limit derived inside.
--                  Callers cannot supply a user_id or a spoofed limit.
--
-- SECURITY DEFINER: runs as postgres (superuser, table owner of
--                  public.upload_allowance). Can UPSERT regardless of the
--                  client privilege revocations in step 3 above.
--
-- SET search_path = '': empty string.
--                  Removes all implicit schema resolution.
--                  pg_catalog is always implicitly available (to_char,
--                  now, cast operators, etc.) — a PostgreSQL invariant.
--                  auth.uid() uses the explicit "auth." prefix — search_path
--                  has no effect on fully-qualified names.
--                  All application table references use "public." prefix.
--
-- auth.uid():      reads request.jwt.claim.sub, a session GUC set by the
--                  Supabase storage service before the INSERT begins.
--                  NOT affected by SECURITY DEFINER (which changes
--                  CURRENT_USER for privilege checks, not for GUC reads).
--
-- Atomicity:       ON CONFLICT DO UPDATE acquires a row-level exclusive lock
--                  on (user_id, month), serialising concurrent uploads per
--                  user. The UPSERT runs in the same Postgres transaction as
--                  the storage INSERT. If the INSERT rolls back, the UPSERT
--                  rolls back with it.
--
-- Subscription:    Reads public.subscriptions.status at call time.
--                  status = 'pro'       → 12 uploads/month
--                  status = 'free'      → 3  uploads/month
--                  status = 'cancelled' → 3  uploads/month (falls to else)
--                  no row               → 3  uploads/month (null check below)

create or replace function internal.check_and_increment_upload_allowance()
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id       uuid    := auth.uid();
  v_month         text    := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_monthly_limit integer;
  v_new_count     integer;
begin
  -- Reject calls with no authenticated session.
  if v_user_id is null then
    return false;
  end if;

  -- Derive the monthly upload limit from subscription status at call time.
  -- Fully qualified: public.subscriptions (columns: user_id, status).
  select
    case when status = 'pro' then 12 else 3 end
  into  v_monthly_limit
  from  public.subscriptions
  where user_id = v_user_id;

  -- No subscription row: treat as free tier.
  if v_monthly_limit is null then
    v_monthly_limit := 3;
  end if;

  -- Atomic UPSERT with quota gate.
  -- First upload this month → INSERT (uploads_used = 1).
  -- Subsequent uploads      → ON CONFLICT DO UPDATE increments.
  -- At the limit            → WHERE blocks the update, RETURNING yields NULL,
  --                           function returns false → upload rejected.
  -- Fully qualified: public.upload_allowance in both INSERT target and
  -- the conflict-resolution reference in the SET clause.
  insert into public.upload_allowance (user_id, month, uploads_used)
  values (v_user_id, v_month, 1)
  on conflict (user_id, month) do update
    set uploads_used = public.upload_allowance.uploads_used + 1
  where public.upload_allowance.uploads_used < v_monthly_limit
  returning uploads_used into v_new_count;

  -- NULL  → quota exhausted → reject upload
  -- value → slot consumed   → allow upload
  return v_new_count is not null;
end;
$$;


-- ─── 6. Function execution permissions ───────────────────────────────────────
-- PostgreSQL grants EXECUTE to PUBLIC by default on function creation.
-- Remove that grant immediately.

revoke execute
  on function internal.check_and_increment_upload_allowance()
  from public;

revoke execute
  on function internal.check_and_increment_upload_allowance()
  from anon;

-- Grant EXECUTE to authenticated.
-- Required because storage RLS policy expressions run with the privileges
-- of the calling role (PostgreSQL §5.10).
-- The function is in "internal" (not in PostgREST db_schema) so this GRANT
-- does NOT create a reachable /rest/v1/rpc/ endpoint.
grant execute
  on function internal.check_and_increment_upload_allowance()
  to authenticated;


-- ─── 7. Remove the old unconstrained INSERT policy ───────────────────────────
-- Policy name confirmed from migration 002: "roast_images_upload_own_folder"

drop policy if exists "roast_images_upload_own_folder" on storage.objects;


-- ─── 8. Create revised Storage INSERT policy ─────────────────────────────────
-- Replaces the policy dropped above.
--
-- CASE expression (not AND):
--   PostgreSQL does not guarantee evaluation order of AND conditions in
--   RLS policy WITH CHECK expressions.
--   A CASE expression guarantees the WHEN condition evaluates before the
--   THEN branch executes.
--
--   The quota function is ONLY called when both prerequisites pass:
--     1. bucket_id = 'roast-images'            (correct bucket)
--     2. first folder segment = auth.uid()      (authenticated user's folder)
--
--   If either fails, the ELSE false branch fires immediately.
--   The quota counter is NEVER incremented for structurally invalid uploads.

create policy "roast_images_upload_own_folder"
  on storage.objects
  for insert
  to authenticated
  with check (
    case
      when bucket_id = 'roast-images'
       and (storage.foldername(name))[1] = auth.uid()::text
      then internal.check_and_increment_upload_allowance()
      else false
    end
  );


commit;
