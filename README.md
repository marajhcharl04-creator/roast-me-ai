# 🔥 Roast Me AI

An AI comedy roasting app. Upload a photo or write some text, pick a personality, dial in the intensity, and receive 5 personalised AI-generated roasts. Share them as stylised roast cards, or challenge friends to Roast Battles.

**Tech stack:** Expo 56 · React Native · Expo Router · TypeScript · Supabase (Postgres + Storage + Edge Functions) · Zustand · OpenAI GPT-4o

> ⚠️ This is a **completely separate** Supabase project from Berean. Never reuse Berean's credentials, database, or infrastructure.

---

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 20+ |
| npm | 10+ |
| Supabase CLI | latest (`npm i -g supabase`) |
| EAS CLI | latest (`npm i -g eas-cli`) |
| Expo account | free at expo.dev |
| Supabase account | free at supabase.com |
| OpenAI API key | GPT-4o access required |

---

## Setup

### 1 — Clone and install

```bash
cd "/home/charl/roast me  ai"
npm install
cp .env.example .env.local   # fill in your credentials
```

### 2 — Supabase project

1. Create a **new** project at [supabase.com/dashboard](https://supabase.com/dashboard) — name it `roast-me-ai`.
2. In the **SQL Editor**, run migrations in order:
   ```
   supabase/migrations/001_initial_schema.sql
   supabase/migrations/002_storage.sql
   supabase/migrations/003_functions.sql
   supabase/migrations/004_battles_and_moderation.sql
   supabase/migrations/005_admin_and_retention.sql
   ```
   Or push all at once: `supabase db push`

3. Set Edge Function secrets:
   ```bash
   supabase secrets set OPENAI_API_KEY=sk-your-key
   supabase secrets set SUPABASE_SERVICE_ROLE_KEY=your-service-role-key
   supabase secrets set WEBHOOK_SECRET=your-random-32-char-string
   ```

4. Deploy Edge Functions:
   ```bash
   supabase functions deploy roast-generator
   supabase functions deploy upgrade-subscription
   supabase functions deploy delete-account
   ```

### 3 — Environment variables

Fill in `.env.local`:
```
EXPO_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
EXPO_PUBLIC_SUPABASE_ANON_KEY=your-anon-key
```

### 4 — Generate assets (already done, re-run if needed)

```bash
node scripts/generate-assets.js
```

---

## Running Locally

```bash
npm start          # Expo dev server → press 'a' for Android, 'w' for web
npm run android    # run directly on emulator/device
npm run web        # web browser
```

---

## Android Build (EAS)

```bash
eas login
eas build --profile preview --platform android    # APK for testing
eas build --profile production --platform android  # AAB for store (DO NOT publish yet)
```

Set `extra.eas.projectId` in `app.config.ts` after `eas init`.

---

## Web Deployment (Vercel)

```bash
npx expo export --platform web   # builds to dist/
vercel --prod                     # deploy (DO NOT use production env yet)
```

`vercel.json` is already configured with SPA rewrites.

---

## Architecture

```
app/
  _layout.tsx           Root layout: auth guard, splash, navigation
  (auth)/               Login, register
  (tabs)/               Home, Studio, History, Battle, Profile
  roast-card.tsx        Shareable card (ViewShot + Sharing)
  paywall.tsx           Pro subscription upsell
  admin/index.tsx       Admin dashboard (is_admin only)

components/
  CreditBadge           Credits display with paywall tap
  PersonalityCard       Animated personality selector
  RoastCard             History item with share/delete/report
  UpgradeBanner         Dismissible Pro upsell

hooks/
  useAuth               Zustand: session, profile, guest mode
  useRoast              Zustand: generate, history, select, delete
  useSubscription       Zustand: credits, upgrade (via Edge Function)

lib/
  supabase.ts           Client with SecureStore (native) / localStorage (web)
  constants.ts          Personalities, credit costs, pricing
  types.ts              Full TypeScript domain types

supabase/
  functions/
    roast-generator/    AI proxy: JWT auth, credit check, OpenAI, deduction
    upgrade-subscription/ Subscription upsert (service_role)
    delete-account/     Full account + storage deletion (admin API)
  migrations/           001–005 SQL (schema, storage, functions, battles, admin)
```

**Data flow:**
```
App → Supabase Auth → JWT
   → roast-generator Edge Function
     → check is_banned (profiles)
     → get_user_credits RPC (service_role)
     → Download image from storage (service_role)
     → OpenAI GPT-4o / GPT-4o-mini
     → deduct_credits RPC (atomic, service_role)
     → Insert roast row + usage_record
   → Return { roasts[], roast_id }
```

**Design tokens:** bg `#0F0F0F`, surface `#1A1A1A`, orange `#FF6B2B`, purple `#8B5CF6`, text `#FFFFFF`, muted `#9CA3AF`

---

## Credit System

| Action | Cost | Notes |
|---|---|---|
| Text roast | 3 credits | gpt-4o-mini |
| Photo roast | 10 credits | gpt-4o vision |
| Battle challenge | 5 credits | Pro only |
| Free starter | 5 credits | On registration |
| Pro monthly | 100 credits | Via upgrade-subscription |

---

## Subscription

| Plan | Price | Credits | Features |
|---|---|---|---|
| Free | — | 5 starter | Text roasts, 3 personalities |
| Pro | $1.99/month | 100/month | All features, Battles |

Payments: **test-mode only** (simulated via `upgrade-subscription` Edge Function). Real payments require Google Play billing + Stripe/Yoco webhook integration.

---

## Edge Functions

### `roast-generator`
- Verifies JWT (rejects banned users)
- Server-side credit check (`get_user_credits` RPC)
- Downloads image from private storage via service_role
- Calls OpenAI (gpt-4o photo / gpt-4o-mini text)
- Atomic credit deduction (`deduct_credits` RPC)
- Inserts roast + usage_record rows
- Logs real token counts + cost estimates

### `upgrade-subscription`
- Accepts JWT (app) or `X-Webhook-Secret` (payment webhooks)
- Supports `upgrade`, `downgrade`, `sync` actions
- Never stacks credits on already-active Pro
- Ready for Google Play / Stripe / Yoco webhook integration

### `delete-account`
- Deletes storage objects from private bucket
- Deletes all user data rows
- Calls `auth.admin.deleteUser()` (admin API, service_role)

---

## Security

- All tables have Row Level Security enabled
- Users can only read/write their own data
- `subscriptions` and `usage_records` are write-protected from clients (service_role only)
- `deduct_credits` and `reset_monthly_credits` RPCs are service_role-only
- Storage bucket is private with per-user folder policies
- Ban enforcement via RLS policies (migration 005) + Edge Function check
- API keys never in client bundle — Supabase secrets only

---

## What's Working

- ✅ Full auth (register with email confirm, login, guest mode, session persistence)
- ✅ Roast Studio (photo + text, 6 personalities, intensity 1–5)
- ✅ Image upload to private Supabase Storage
- ✅ AI generation (Edge Function → OpenAI → 5 roasts)
- ✅ Server-side credit enforcement (atomic, never client-trusted)
- ✅ Roast selection persistence (selected_roast column)
- ✅ Roast history with signed image URLs
- ✅ Shareable roast card (ViewShot screenshot + Sharing)
- ✅ Roast Battles (create challenge, accept/counter with modal, community voting, winner determination)
- ✅ Report content (from RoastCard, History, roast-card screen)
- ✅ Subscription upgrade via Edge Function (test-mode)
- ✅ Subscription downgrade (test-mode)
- ✅ Account deletion (full cleanup including auth.users via admin API)
- ✅ Admin dashboard (stats, user management, ban toggle, report review)
- ✅ Battles-won stat (real DB query)
- ✅ Banned user enforcement (RLS + Edge Function)
- ✅ Usage logging with real token counts + cost estimates
- ✅ Branded app icons + splash (512px/1024px/2048px)
- ✅ Vercel web deployment config
- ✅ EAS Android build config
- ✅ TypeScript strict mode — zero errors

---

## What Needs Production Setup

| Item | Status | Notes |
|---|---|---|
| Google Play billing | Stub | `react-native-purchases` referenced but not wired |
| Stripe / Yoco / PayStack | Stub | `upgrade-subscription` webhook endpoint ready |
| iOS StoreKit | Stub | App targets Android + Web initially |
| Email confirmation | Config | Enable in Supabase Auth settings |
| pg_cron battle finalization | Optional | Function exists; enable pg_cron extension |
| Monthly credit reset | Webhook/cron | `reset_monthly_credits()` RPC exists |
| Push notifications | Not started | Expo Notifications setup needed |
| Edit profile screen | Stub alert | UI placeholder only |
| Account settings screen | Stub alert | UI placeholder only |
| Rate limiting per user | Not started | Add to Edge Functions |
| Admin ban auth.users | Partial | `is_banned` profile column enforced; auth.users not disabled |
| EAS projectId | Placeholder | Run `eas init` to get real ID |
| Production domain | Not purchased | — |

---

## Running Migrations

```bash
# Against your hosted Supabase project:
supabase db push --project-ref your-project-ref

# Or paste each file into the SQL Editor in order (001 → 005)
```

---

## ⛔ Release Restrictions

- Do NOT deploy to production
- Do NOT publish to Google Play
- Do NOT connect a live payment provider
- Do NOT charge real users
- Wait for explicit approval before any public release
