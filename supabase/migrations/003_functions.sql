-- ═══════════════════════════════════════════════════════════════════════════
-- Roast Me AI — Database Functions & Triggers
-- Migration 003
-- ═══════════════════════════════════════════════════════════════════════════

-- Initial credits granted to brand-new free users
create or replace function public.get_initial_credits()
returns integer language sql immutable as $$
  select 5;
$$;

-- ─── handle_new_user() ───────────────────────────────────────────────────────
-- Trigger: creates profile + free subscription when a row lands in auth.users.
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  base_username text;
  final_username text;
  suffix integer := 0;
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

  -- Ensure uniqueness
  final_username := base_username;
  while exists (select 1 from public.profiles where username = final_username) loop
    suffix := suffix + 1;
    final_username := left(base_username, 20 - length(suffix::text)) || suffix::text;
  end loop;

  -- Create profile
  insert into public.profiles (id, username, display_name)
  values (new.id, final_username, coalesce(new.raw_user_meta_data->>'display_name', final_username));

  -- Create free subscription with starter credits
  insert into public.subscriptions (user_id, status, plan, credits_remaining, credits_reset_at)
  values (
    new.id,
    'free',
    'free',
    public.get_initial_credits(),
    now() + interval '1 month'
  );

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ─── get_user_credits(user_id) ──────────────────────────────────────────────
create or replace function public.get_user_credits(p_user_id uuid)
returns integer
language sql
security definer
set search_path = public
stable
as $$
  select coalesce(
    (select credits_remaining from public.subscriptions where user_id = p_user_id),
    0
  );
$$;

-- ─── deduct_credits(user_id, amount) ────────────────────────────────────────
-- Deducts credits atomically. Raises if insufficient.
create or replace function public.deduct_credits(p_user_id uuid, p_amount integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  new_balance integer;
begin
  if p_amount < 0 then
    raise exception 'Credit amount must be non-negative';
  end if;

  update public.subscriptions
  set credits_remaining = credits_remaining - p_amount,
      updated_at = now()
  where user_id = p_user_id
  returning credits_remaining into new_balance;

  if new_balance is null then
    raise exception 'No subscription record found for user %', p_user_id;
  end if;

  if new_balance < 0 then
    raise exception 'Insufficient credits: attempted to deduct %, balance is %',
      p_amount, new_balance + p_amount
    using errcode = 'P0001';  -- raise_exception
  end if;

  return new_balance;
end;
$$;

-- ─── reset_monthly_credits() ────────────────────────────────────────────────
-- Called by cron / payment webhook on renewal. Resets credits for all active
-- Pro subscriptions whose reset date has passed.
create or replace function public.reset_monthly_credits()
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  updated_count integer;
begin
  update public.subscriptions
  set credits_remaining = 100,  -- PRO_MONTHLY_CREDITS
      credits_reset_at = now() + interval '1 month',
      updated_at = now()
  where status = 'pro'
    and (credits_reset_at is null or credits_reset_at <= now());

  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;

-- Grant execute to authenticated (read-only helpers)
grant execute on function public.get_user_credits(uuid) to authenticated;
revoke execute on function public.deduct_credits(uuid, integer) from authenticated;
revoke execute on function public.reset_monthly_credits() from authenticated;
-- deduct_credits / reset_monthly_credits are invoked by service_role
-- (Edge Functions) only — clients must never deduct their own credits.
