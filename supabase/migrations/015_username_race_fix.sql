-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Username suffix race and math fix
-- Migration 015  (runs after 014)
--
-- Resolves C8: handle_new_user() suffix loop has two problems:
--   1. left(base_username, 20 - length(suffix::text)) produces a negative
--      first argument when suffix is large (e.g. suffix=1234567890 →
--      20-10 = 10, still OK; but suffix=99999999999 → 20-11 = 9, still OK).
--      Actually Postgres left() with a negative count returns '' (empty string),
--      so very long suffixes produce names like '' || '12345678901' = an
--      11-char name starting with digits — not ideal but not empty.
--      Fix: cap base at exactly (20 - length(suffix::text)) with a minimum of 1.
--   2. The uniqueness loop is not race-safe: two concurrent signups with the
--      same base username both compute suffix=0, both INSERT, one fails with
--      a unique-constraint violation and the signup is lost to the client.
--      Fix: wrap the INSERT in an EXCEPTION handler that retries once with a
--      random UUID suffix on unique_violation.
-- ═══════════════════════════════════════════════════════════════════════════

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  base_username  text;
  final_username text;
  suffix         integer := 0;
  max_suffix_len integer := 6;  -- reserve 6 chars for suffix → base ≤ 14
  base_max_len   integer;
begin
  -- Derive username from raw_user_meta_data or email prefix
  base_username := coalesce(
    nullif(regexp_replace(new.raw_user_meta_data->>'username', '[^a-zA-Z0-9_]', '', 'g'), ''),
    regexp_replace(split_part(new.email, '@', 1), '[^a-zA-Z0-9_]', '', 'g'),
    'user'
  );
  base_username := left(base_username, 20);
  if char_length(base_username) < 3 then
    base_username := left(base_username || '_user', 20);
  end if;

  -- Find a unique username by appending incrementing numeric suffixes.
  -- We cap the suffix search at 9999 to avoid an infinite loop.
  final_username := base_username;
  while exists (
    select 1 from public.profiles where username = final_username
  ) and suffix < 9999 loop
    suffix := suffix + 1;
    base_max_len := greatest(1, 20 - length(suffix::text));
    final_username := left(base_username, base_max_len) || suffix::text;
  end loop;

  -- If still not unique (suffix exhausted), use a short UUID fragment.
  if exists (select 1 from public.profiles where username = final_username) then
    final_username := left(base_username, 12) || '_' || left(gen_random_uuid()::text, 7);
  end if;

  -- Create profile — wrap in EXCEPTION so a concurrent identical username
  -- (race between the loop check and the INSERT) retries once with a uuid suffix.
  begin
    insert into public.profiles (id, username, display_name)
    values (
      new.id,
      final_username,
      coalesce(new.raw_user_meta_data->>'display_name', final_username)
    );
  exception when unique_violation then
    -- Concurrent signup claimed the name between our check and our insert.
    final_username := left(base_username, 12) || '_' || left(gen_random_uuid()::text, 7);
    insert into public.profiles (id, username, display_name)
    values (
      new.id,
      final_username,
      coalesce(new.raw_user_meta_data->>'display_name', final_username)
    );
  end;

  -- Create free subscription with starter credits
  insert into public.subscriptions (user_id, status, plan, credits_remaining, credits_reset_at)
  values (
    new.id,
    'free',
    'free',
    public.get_initial_credits(),
    now() + interval '1 month'
  )
  on conflict (user_id) do nothing;  -- guard against duplicate trigger fires

  return new;
end;
$$;
