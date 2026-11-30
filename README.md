# 🔥 Roast Me AI

An AI comedy roasting app. Take a photo or write some text, pick a roast personality, set the intensity, and get 5 AI-generated roasts back. Share them as stylized roast cards or challenge friends to Roast Battles.

**Tech stack:** Expo 56 · React Native · Expo Router · TypeScript · Supabase · Zustand

> ⚠️ This Supabase project is **completely separate** from the Berean project. Never reuse Berean's credentials or database.

---

## Prerequisites

- Node.js 20+ (required by Expo SDK 56)
- npm 10+
- A Supabase account (free tier works) — [supabase.com](https://supabase.com)
- An OpenAI API key with GPT-4o access
- For Android builds: EAS CLI (`npm i -g eas-cli`) and an Expo account
- Supabase CLI (for local dev / function deployment): `npm i -g supabase`

## Clone and Install

```bash
cd "/home/charl/roast me  ai"
npm install
cp .env.example .env.local   # then fill in your values (see below)
```

## Supabase Setup

1. **Create a new project** at [supabase.com/dashboard](https://supabase.com/dashboard) — name it `roast-me-ai`. Choose a region near your users (e.g. `eu-central` or `af-south` if available).
2. **Run the migrations.** In the SQL Editor, run in order:
   - `supabase/migrations/001_initial_schema.sql`
   - `supabase/migrations/002_storage.sql`
   - `supabase/migrations/003_functions.sql`

   Or with the CLI: `supabase db push`
3. **Set the secrets** for the Edge Function:
   ```bash
   supabase secrets set OPENAI_API_KEY=sk-your-key
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   ```
   The service role key is in Project Settings → API. Never put it in the app bundle.
4. **Deploy the Edge Function:**
   ```bash
   supabase functions deploy roast-generator
   ```
5. Optionally schedule monthly credit resets (pg_cron or a monthly webhook) to call `reset_monthly_credits()`.

## Environment Variables

Create `.env.local` (git-ignored):

```
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

The OpenAI key and service-role key are **server-side only** and set via `supabase secrets set`.

## Running Locally

```bash
npm start              # Expo dev server
# then press: a (Android emulator), w (web), or scan QR with Expo Go
```

Note: assets (`icon.png`, `splash.png`, etc.) referenced by `app.config.ts` must exist in `assets/` before `expo start` — generate or replace them as needed.

## Running on Android

**Dev (emulator/device):**
```bash
npm run android
```

**EAS build:**
```bash
eas login
eas build --profile preview --platform android     # APK, internal distribution
eas build --profile production --platform android   # AAB, store distribution
```

Set your EAS project ID in `app.config.ts` → `extra.eas.projectId` after running `eas init`.

## Edge Function Details

`supabase/functions/roast-generator/index.ts`:

- Verifies the caller's Supabase JWT (RLS-safe)
- Checks credit balance server-side via `get_user_credits()` — **the client is never trusted for credit deductions**
- Rejects inputs containing hate-speech markers; roasts never identify people or generate sexual content
- Calls OpenAI (GPT-4o for photo roasts, GPT-4o-mini for text), generating exactly 5 roasts
- Deducts credits atomically via `deduct_credits()`, saves the roast row, and logs a usage record (all via service role)
- 25s timeout, one retry on 429, CORS enabled

## Testing Guide

### Auth
1. Register at `/register` with a unique username and 8+ character password; confirm the 18+ and privacy checkboxes
2. Confirm your email (Supabase sends a confirmation link), then sign in
3. Verify a `profiles` row and a `free` `subscriptions` row were auto-created (the `handle_new_user` trigger)
4. Sign out, sign in, and check session persistence

### Roasts
1. Go to Roast Studio, choose Text, write something self-deprecating, pick a personality, set intensity, and generate
2. You should receive 5 roasts; tap one to select it, then create a roast card
3. For Photo mode: grant camera/gallery permission, pick an image ≤5MB (client-side validation), and generate
4. Check History: roasts appear, pull-to-refresh works, delete works

### Credits
1. New free accounts get 5 starter credits (text roast costs 3, photo 10)
2. Generate until credits are insufficient: the Edge Function returns 402 and the app shows the paywall
3. On the paywall, use the test-mode button to activate Pro (100 credits) and verify credits reset date updates
4. Verify `usage_records` rows in Supabase for each generation

### Billing Sandbox
- Android: test the Google Play billing path with license-testing accounts once `react-native-purchases` is wired up
- Web: the paywall shows a placeholder test-mode activation (Stripe/Yoco integration point)

## Architecture Overview

```
app/
  _layout.tsx           Root: auth guard, splash, dark theme
  (auth)/               Login, register (guest mode supported)
  (tabs)/               Home, Roast Studio, History, Battle, Profile
  roast-card.tsx        Full-screen shareable card (ViewShot + Sharing)
  paywall.tsx           Pro subscription (R49/month)
  admin/index.tsx       Admin dashboard (is_admin profiles only)
components/             RoastCard, PersonalityCard, CreditBadge, UpgradeBanner
hooks/                  useAuth, useRoast, useSubscription (Zustand stores)
lib/                    supabase client, constants, types
supabase/
  migrations/           Schema, RLS, storage, DB functions
  functions/            roast-generator Edge Function (Deno)
```

**Data flow:** App → Supabase (RLS: users only touch their own rows) → Edge Function verifies JWT + credits → OpenAI → roast saved → credits deducted server-side → response to app.

**Design tokens:** bg `#0F0F0F`, surface `#1A1A1A`, orange `#FF6B2B`, purple `#8B5CF6`, text `#FFFFFF`, muted `#9CA3AF`.

## What Works / What Needs Production Setup

### Works
- Full auth flow (register with validation, login, guest, session persistence)
- 6 personalities, intensity 1–5, text and photo roasts (through the Edge Function)
- Credit enforcement client-side and server-side (RPC)
- Roast history, sharing, roast cards
- RLS on all tables, storage policies for private per-user folders
- Admin dashboard skeleton, paywall UI, battle flow (Pro-gated)

### Needs Production Setup
- `assets/` (icon, splash, adaptive icon, favicon) — must be generated
- Google Play billing via `react-native-purchases` (test-mode Pro activation is in place)
- Web payments (Stripe/Yoco) — placeholder
- Battle voting UI + `roast_battles` voting endpoints
- Admin ban toggle needs a secure service-role endpoint
- Push notifications, deep links, rate limiting per user
- `AI usage chart` in admin is a data-only placeholder
