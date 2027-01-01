# Roast Me AI — Google Play Data Safety Assessment

**Status:** Local draft report for owner review. Nothing has been submitted to Google Play Console.
**App:** Roast Me AI — `com.roastmeai.app`, versionName 1.0.0
**Prepared:** Evidence-based on the current repository source, installed dependency versions, and provider documentation listed in Section 7.

---

## 1. Executive summary

Roast Me AI directly collects a limited set of user data: usernames/display names (Name category), email address (account creation), user IDs (Supabase UUID; also transmitted to RevenueCat as its app user ID), approximate location (IP-derived country via RevenueCat SDK), user-submitted roast text, user-submitted photographs (camera or library), user-generated battle content (names and roast text visible to other authenticated users within the app), purchase-history events delivered via RevenueCat webhooks, and app-activity data in the form of usage records and daily feature counters. The app contains no analytics, advertising, crash-reporting, or tracking SDKs of its own. Third-party processors acting on the developer's behalf are Supabase (auth, database, storage — EU/Ireland), OpenAI (AI generation — photos and text submitted by users are transmitted to OpenAI using `gpt-4o` for photo roasts and Daily Jokes, and `gpt-4o-mini` for text roasts, Headline Roast comedy, and news summaries), RevenueCat (subscription management — purchase history and approximate location are collected by the RevenueCat SDK), Google (Sign-In, Play Billing). All identified external data transfers are to service providers; no user data is transferred to an independent third party.

Account deletion exists in-app and deletes photos, roasts, usage records, votes, reports, and — via database cascade — profile, subscription state, headline-roast data, daily-jokes counters, battle participation, and processed RevenueCat event log rows. Some records survive: referral audit rows (user IDs nulled), reports naming the user (ID nulled), RevenueCat webhook queue payloads containing the account UUID (no automatic deletion period is currently defined or implemented for these webhook queue records), RevenueCat-side data, OpenAI-side inputs under OpenAI's own policy, and Supabase infrastructure backup copies pending rotation.

Proposed headline answers: **Data collected — Yes. Data shared — owner decision (see the Battle-visibility classification note)**: all cross-app transfers identified — Supabase, OpenAI, RevenueCat, Google Play Billing — are service providers processing on our behalf, and the only remaining "shared"-candidate flows are visibility to other authenticated users *inside* Roast Me AI (battle usernames and roast text, and UUIDs readable through public read policies). A per-category answer sheet is in Section 10.

---

## 2. Category table (all Google Play Data safety categories)

| Category | Collected? | Shared? | Ephemeral? | Required/Optional | Purpose | In-transit encryption | Deletion available | Evidence |
|---|---|---|---|---|---|---|---|---|
| **Personal info → Name** | Yes | No (in-app visibility to other authenticated users does not constitute third-party sharing under Google's Data Safety definition; battle usernames and display names are visible to other app users within Roast Me AI — see §9) | No | Required (username is mandatory at registration) | App functionality — public handle used across battles and profiles | Yes | Yes — profile row removed by account deletion cascade | User-chosen username (unique handle, `profiles.username`) is displayed to other users as `@handle` in battles (`app/(tabs)/battle.tsx` participant rendering; identical enrichment in `app/(tabs)/history.tsx`); the separate editable `display_name` is stored in `profiles` and readable by all authenticated users under `profiles_select_all` (`supabase/migrations/001_initial_schema.sql`); Google's Name category includes nicknames |
| **Personal info → Email address** | Yes | No (processed by Supabase Auth as our service provider; Google Sign-In delivers the Google-account email into the same Supabase auth record) | No | Required (account creation) | App functionality — account, authentication, password reset, support contact | Yes (TLS to Supabase) | Yes — `auth.users` row removed by `delete-account` | `hooks/useAuth.ts` `signUp` / `signInWithGoogle` / `resetPasswordForEmail`; `supabase/functions/delete-account/index.ts` step 4 |
| **Personal info → User IDs** | Yes | No (UUID transferred to RevenueCat as our service provider — not third-party sharing under Google's service-provider exemption; UUIDs are readable by other authenticated users inside the app via public battle/profile read policies, but in-app visibility is not third-party sharing — see §9) | No | Required | App functionality — account identity, entitlement matching | Yes (TLS to Supabase and RevenueCat) | Yes — UUID key cascades with account deletion; RevenueCat-side ID not deleted (see §8) | `lib/revenueCat.ts` `logInUser(supabaseUserId)`; FK `ON DELETE CASCADE` across schema; `roast_battles` rows carry `challenger_id`/`opponent_id` UUID columns fetched with `select('*')` under participant/public policies (`001_initial_schema.sql`, migration 008); `profiles.id` and `referral_code` readable by all authenticated users under `profiles_select_all` |
| **Personal info → Address** | No | No | — | — | — | — | — | No address fields anywhere in schema or client code |
| **Personal info → Phone number** | No | No | — | — | — | — | — | No phone collection; no SMS permission |
| **Personal info → Other personal info (approximate location — IP-derived country)** | Yes — provider-derived only (RevenueCat) | No | No | Required | Analytics | Yes | Via RevenueCat support request | RevenueCat official Data safety guide marks the Location category "✅ Required when using RevenueCat" with the note "Approximate location may apply to IP-derived country. Precise location is not collected." The app itself requests no location permission and configures no location-related SDK behaviour (`lib/revenueCat.ts` calls only configure/logIn/offerings/purchase/restore/customer-info); no attribution integrations exist and `collectDeviceIdentifiers` is never called. Declared as provider-derived coarse country only — precise location must never be declared |
| **Personal info → Other personal info (photos/text content itself)** | See "Photos and videos" / "Other user-generated content" rows | — | — | — | — | — | — | Photos and submitted text may contain faces, names, or other personal information the user includes |
| **Financial info → User payment info** | No | No | — | — | — | — | — | Payment cards/billing addresses are handled exclusively by Google Play Billing; app never receives them (`app/paywall.tsx` purchase flow; `lib/revenueCat.ts` `purchasePackage`) |
| **Financial info → Purchase history** | Yes | No | No | Required (per RevenueCat SDK disclosure guidance) | App functionality + Analytics (entitlement state, credit grants, webhook idempotency) | Yes | Partially — event log rows cascade-deleted with the account; queue payload records retained (see §8); RevenueCat-side data not deleted | RevenueCat official Data safety guide ("Financial Info — Purchase history: Required"); `supabase/functions/upgrade-subscription/index.ts` webhook handler; `rc_webhook_events` (`019_rc_event_idempotency.sql`), `rc_webhook_queue` (`026b_rc_ingress_queue.sql`) |
| **Financial info → Credit score** | No | No | — | — | — | — | — | Not collected |
| **Financial info → Other financial info** | No | No | — | — | — | — | — | Credit balances are in-app consumables, not financial information about the user |
| **Health and fitness** | No | No | — | — | — | — | — | Not collected (full dependency scan performed) |
| **Messages** | No | No | — | — | — | — | — | No email/SMS/in-app messaging features |
| **Photos and videos** | Yes (user-selected/uploaded photos; camera capture also supported) | No — transmitted to OpenAI as our service provider; Google's service-provider carve-out means the transfer is covered by "Collected", not "Shared" | No | Optional (needed only for photo roasts) | App functionality — AI roast generation | Yes (TLS to Supabase Storage and OpenAI API) | Yes — storage objects deleted on roast deletion and account deletion | `app/(tabs)/studio.tsx` `pickImage`/`launchCameraAsync`, upload path; `supabase/functions/roast-generator/index.ts` storage download → validated payload → OpenAI gpt-4o; `delete-account` step 2 |
| **Audio files** | No | No | — | — | — | — | — | Not collected |
| **Files and documents** | No | No | — | — | — | — | — | `expo-document-picker` is declared in package.json but unused in app code (no import sites) |
| **Calendar** | No | No | — | — | — | — | — | Not collected |
| **Contacts** | No | No | — | — | — | — | — | No contacts permission; `expo-media-library` is used solely to save generated roast-card images to the user's own camera roll (`lib/sharing.ts`) |
| **App activity → App interactions** | Yes | No | No | Required | App functionality — usage records (per-roast model/tokens/cost), upload and quota counters, daily jokes and headline-roast daily counters | Yes | Yes — usage records explicitly deleted; per-day counters cascade-deleted | `usage_records` writes in `roast-generator`; `upload_allowance` (`010/011/012/013` migrations); `daily_joke_views`; `headline_roast_views` (`030_headline_roast.sql`) |
| **App activity → In-app search history** | No | No | — | — | — | — | — | No search feature exists |
| **App activity → Installed apps** | No | No | — | — | — | — | — | Not collected |
| **App activity → Other user-generated content** | Yes | No (battle roast text and submitted roast text are visible to other authenticated users inside Roast Me AI, which is not third-party sharing; transmitted to Supabase and OpenAI as service providers only — see §9) | No | Optional (Battle feature) | App functionality — battles and voting | Yes | Yes — battle rows cascade-delete with either participant's account | `app/(tabs)/battle.tsx` create/accept flow; `roast_battles` opening-roast columns (`004_battles_and_moderation.sql`, `008`); `roasts_select_battle_public` policy (`001_initial_schema.sql`) |
| **App activity → Other app activity (referral associations)** | Yes | No | No | Optional (only when a referral code is used) | App functionality — referral credit grants | Yes | Partially — transient attribution rows delete immediately after grant or on account deletion; permanent referral event audit rows are anonymised (IDs nulled) but retained | `025_referral_programme.sql` (`referral_attributions`, `referral_events`, `apply_referral_grant`); `supabase/functions/apply-referral/index.ts`; `hooks/useAuth.ts` `loadProfile` trigger |
| **Web browsing** | No | No | — | — | — | — | — | Article links open in the system browser; no browsing data is collected |
| **App info and performance → Crash logs** | No | No | — | — | — | — | — | No crash SDK (dependency scan); RevenueCat guide confirms RC does not collect crash logs |
| **App info and performance → Diagnostics** | No | No | — | — | — | — | — | Server-side logs contain no user content beyond IDs; no client diagnostics SDK |
| **App info and performance → Other app performance data** | No | No | — | — | — | — | — | Not collected |
| **Device or other IDs** | No | No | — | — | — | — | — | No advertising ID use; no attribution integrations (`collectDeviceIdentifiers` never called); RevenueCat's Android SDK stopped collecting Android ID from v6.9 and we run purchases-android 9.x via react-native-purchases 9.15.3 |

---

## 3. Proposed collected/shared answers (summary)

- **"Does your app collect or share any of the required user data types?" — Yes (collected); No (shared).**
- Collected categories: Name; Email address; User IDs; Approximate location; Purchase history; Photos and videos; App interactions; Other user-generated content; Other app activity (referral records).
- Shared: **No** — all identified data transfers are to service providers (Supabase, OpenAI, RevenueCat, Google) acting on the developer's behalf; battle usernames and roast text are visible to other users inside the same app but are not transferred to an external third party. See the Battle-visibility classification note in §9.
- Note: the OpenAI transmission of photos and submitted text qualifies as Collected, not Shared, under Google's service-provider carve-out.

---

## 4. Purposes (per data type)

| Data | Purpose selections to propose |
|---|---|
| Email address | App functionality |
| User IDs | App functionality |
| Purchase history | App functionality, Analytics (matches RevenueCat's own guidance) |
| Photos and videos | App functionality |
| App interactions | App functionality, Analytics |
| Other user-generated content (roast text, battle roasts) | App functionality |
| Other app activity (referrals) | App functionality |
| Approximate location (if declared) | Analytics — owner decision |

No advertising or fraud-prevention purpose applies to any collected type.

---

## 5. Required versus optional collection

- **Required:** Email address, User IDs, Purchase history (RevenueCat SDK collection cannot be disabled per its guide), App interactions (usage records are written on every roast generation).
- **Optional:** Photos and videos (only when the user requests a photo roast), Other user-generated content (only when the user writes roasts or uses Battles), Other app activity — referral records (only when a referral code is supplied at sign-up).

---

## 6. Encryption and deletion answers

- **Encrypted in transit — Yes** for every collected type: all client traffic uses TLS to Supabase; roast/photo content is transmitted to OpenAI over TLS; RevenueCat SDK traffic is TLS-encrypted per its guide.
- **Data deletion available — Yes**, with caveats the owner should present consistently: in-app account deletion removes roasts, photos, usage records, votes, reports, profile, subscription state, headline-roast data, daily-jokes counters, and processed RevenueCat event log rows. Deletion does **not** remove: anonymised referral audit rows; anonymised reports naming the user; RevenueCat webhook queue payload records (no automatic deletion period is currently defined or implemented for these webhook queue records); RevenueCat-side subscription data (deletion must be requested via support); OpenAI-held inputs (subject to OpenAI's policy); Supabase backup copies (removed on Supabase's rotation schedule).

---

## 7. Third-party provider analysis

| Provider | Role | Data flow from the app | Google Data safety classification | References |
|---|---|---|---|---|
| **Supabase** | Service provider — authentication, Postgres database, private object storage | All account, content, and file data described above; hosted EU (Ireland) | Processor acting on our instructions → counts toward "Collected", not third-party "Shared" | `lib/supabase.ts` client; schema migrations `001–031`; storage policies `002/010/011` |
| **OpenAI** | Service provider — AI generation | Photo roasts: uploaded image data sent to gpt-4o vision endpoint. Text roasts: submitted text (≤2,000 chars) sent to gpt-4o-mini. **Daily Jokes: prompts sent to gpt-4o (no user content).** Headline Roast comedy: prompts sent to gpt-4o-mini (no user content). News summaries: prompts sent to gpt-4o-mini (no user content). No account email, username, or user ID is attached to any OpenAI request. Single endpoint: `https://api.openai.com/v1/chat/completions`. OpenAI's published default: not used for training; abuse-monitoring logs retained up to 30 days. No ZDR or Modified Abuse Monitoring is claimed unless independently confirmed | Processor for the app's core functionality → counts toward "Collected", not third-party "Shared" (Google service-provider carve-out); service-provider carve-out applies to all four call sites | `supabase/functions/roast-generator/index.ts` (`gpt-4o`/`gpt-4o-mini`); `headline-roast/index.ts` (`gpt-4o-mini`); `headline-news-collector/index.ts` (`gpt-4o-mini`); `daily-jokes-generator/index.ts` (`gpt-4o`); OpenAI data-controls documentation: developers.openai.com/api/docs/guides/your-data |
| **RevenueCat** | Service provider — subscription entitlements and purchase webhooks | App sends the Supabase UUID as app user ID (`Purchases.logIn`). No name or email is sent by the app. SDK collects purchase history (its guide: required disclosure) and encrypts in transit. SDK does **not** collect crash logs, photos, contacts, or browsing data; Android ID collection was removed from SDK v6.9 onward; device/advertising identifiers apply only when attribution integrations are used — none are integrated (no `collectDeviceIdentifiers` call exists in the codebase) | Purchase history → Collected (required). Device IDs → No. Personal info → No (we never populate customer attributes with names/emails). RC Paywall app-interaction disclosures do not apply (custom paywall UI, not RC paywalls) | RevenueCat official guide: https://www.revenuecat.com/docs/platform-resources/google-platform-resources/google-plays-data-safety ; Tenjin attribution doc note on Android ID removal (v6.9+); installed `react-native-purchases` 9.15.3 (verified in package-lock); `lib/revenueCat.ts` |
| **Google — Sign-In** | Authentication provider | Native Android path exchanges a Google ID token via Supabase; Google processes the sign-in interaction and the account email lands in the Supabase auth record | Google's own processing is covered by declaring Email address (and User IDs) as collected | `hooks/useAuth.ts` `signInWithGoogle`; `GOOGLE_AUTH_SETUP.md`; `app.config.ts` google-signin plugin (Firebase-free path) |
| **Google Play Billing** | Payment processor | All payment details stay with Google; the app receives only webhook subscription events via RevenueCat | Payment info not collected by the app; Purchase history declared as collected | `app/paywall.tsx`; `eas.json` submit track; `app.config.ts` expo-build-properties Play Billing injection |

No other third-party SDKs are bundled: the full direct-dependency list was enumerated ( Expo framework modules, Supabase, Google Sign-In, react-native-purchases, zustand, view-shot, and standard React Native libraries ). Sentry/Segment packages present in `package-lock.json` belong to the `eas-cli` build tool, not the app bundle.

---

## 8. Account deletion and retention analysis

`supabase/functions/delete-account/index.ts` executes, in order: storage object deletion for the user's folder, deletion of `battle_votes`, `usage_records`, `roasts`, and `reports` rows authored by the user, then `admin.auth.admin.deleteUser`, which cascades to `profiles`, `subscriptions`, `roast_battles` (participant rows), `referral_attributions`, `headline_roast_views`, `headline_roast_cache`, and `rc_webhook_events` (the processed-event log has `user_id … ON DELETE CASCADE` per migration 019).

Records that remain after account deletion:

1. **Referral audit rows** — `referral_events` FKs are `ON DELETE SET NULL`; rows persist with nulled identifiers (migration 025).
2. **Reports naming the deleted user** — `reported_user_id` set to null; the report row persists for moderation (migration 001).
3. **RevenueCat webhook queue payload records** — `rc_webhook_queue` (migration 026b) stores the full raw webhook JSON, which embeds the Supabase UUID as `app_user_id`; it has no foreign key to `auth.users`, and the deletion function does not touch it. No automatic deletion period is currently defined or implemented for these webhook queue records.
4. **RevenueCat-side data** — no RC deletion API call is made by the deletion function; request-based deletion via the RC dashboard/REST API is possible and support-mediated (`support@roastmeai.app`).
5. **OpenAI-side inputs** — subject to OpenAI's own retention policy; we make no deletion claim on OpenAI's behalf.
6. **Supabase infrastructure backups** — deleted accounts persist in backup copies until Supabase's backup rotation completes; the exact rotation duration is not fixed in our code and is **UNVERIFIED — OWNER REVIEW REQUIRED** if a specific period must be stated.

Retention targets of 90 days for images and 365 days for roast records exist as configuration values in `app_settings` (migration 005) but are **not enforced by any automated process**; the four active cron jobs (battle finalisation, monthly credit reset, daily jokes generation, headline news collection) do not delete user content.

---

## 9. Battle-visibility in-app sharing classification note

**Google's definition (official guidance, fetched verbatim):** "Data is generally considered 'shared' when it is accessed by the app and transferred to a third party. In some cases, app developers do not need to declare data that is transferred to others as 'shared': … The data is transferred to a third party based on a specific action that you initiate, where you reasonably expect the data to be shared."

**Relevant facts established by source inspection:**

- All data recipients identified in the assessment (Supabase, OpenAI, RevenueCat, Google) are service providers processing on the developer's behalf. Under Google's carve-out ("transferred to a service provider to process it on the developer's behalf"), none of these transfers need be declared as "Shared".
- Battle usernames (`@handle`) and battle roast text are visible to other authenticated users *inside Roast Me AI*, not sent to any external third party. Supabase UUIDs appear in battle rows fetched by other users via in-app read policies.
- Google's guidance consistently frames "shared" as a transfer "to a third party". In-app visibility to other users of the same app is a different concept; it is the user's own submission to a feature whose output is the community voting screen.
- The "user-initiated action where disclosure is reasonably expected" note in Google's guidance further supports the position that in-app battle content — voluntarily submitted by both participants for community voting — need not be declared as Shared.

**Recommended declaration:** Shared = **No** for Name, User IDs, and Other user-generated content, with the understanding that the in-app-visibility disclosure belongs in the privacy policy's battle section (already present) rather than the Data Safety "Shared" column, which is reserved for external third-party transfers.

The "Shared" question in Section 10 below reflects this interpretation. If Google's Play review team disagrees and queries the declaration, the accurate response is that all transfers are either service-provider processing or in-app community visibility, and no user data is transferred to an independent third party outside those categories.

---

## 10. Outstanding security-hardening items (engineering tasks — do not modify without explicit approval)

### 10a. Broad `profiles_select_all` read policy

`supabase/migrations/001_initial_schema.sql` creates:

```sql
create policy "profiles_select_all" on public.profiles
  for select using (true);
```

This makes every row in `profiles` — including `display_name`, `referral_code`, `is_banned`, `banned_reason`, and the profile `id` (auth UUID) — readable by every authenticated user. The app's battle enrichment and opponent-search only need `id, username`, but `select('*')` is available to any PostgREST-savvy client.

**Risk:** any authenticated user can enumerate all usernames, display names, and referral codes. Referral codes linked to sign-up attribution are effectively public. Display names may be real names if users entered them.

**Recommended hardening (owner approval required):** restrict the policy to specific safe columns via a view or an RPC, or replace `select(*)` enrichment calls with `select('id, username')` at every call site and tighten the policy to prevent direct `select *` access.

### 10b. Dormant battle-linked roast-row exposure

`supabase/migrations/001_initial_schema.sql` creates:

```sql
create policy "roasts_select_battle_public" on public.roasts
  for select using (
    exists (
      select 1 from public.roast_battles rb
      where (rb.challenger_roast_id = roasts.id or rb.opponent_roast_id = roasts.id)
        and rb.status in ('active', 'completed')
    )
  );
```

This policy makes any `roasts` row linked to an active or completed battle readable by all authenticated users — including the `input_text` column (user's submitted roast text) and `image_path` (storage path of an uploaded photo). Currently, battles store opening roasts directly on the `roast_battles` row columns rather than in linked `roasts` rows (`challenger_opening_roast`, `opponent_opening_roast`). The FK columns `challenger_roast_id` and `opponent_roast_id` are NULL in current practice. The exposure is dormant while those FKs remain null.

**Risk:** if a future code path populates `challenger_roast_id`/`opponent_roast_id`, the full roast row — including photo-roast input text and image paths — becomes visible to all users without any additional policy change.

**Recommended hardening (owner approval required):** either drop the `roasts_select_battle_public` policy and enforce battle content access exclusively through the `roast_battles` row columns (which is the current practice), or retain it and remove `input_text` and `image_path` from the columns returned to non-participant callers by moving battle-roast retrieval to a SECURITY DEFINER RPC that selects only the fields safe for public display.

---

## 11. Questions requiring owner confirmation

1. **Data Safety "Data shared" overview answer.** Based on the in-app-visibility classification (Section 9), the recommended answer is **No** for all Shared columns — all identified transfers go to service providers. Confirm this is acceptable before form entry.
2. **Name category.** Confirm "Collected: Yes" for username/display name as a "Name" type.
3. **Deletion URL.** Supply the GitHub Pages URL of `docs/privacy-policy.html` once published.
4. **App interactions purpose.** Confirm "App functionality only" (analytics purpose removed per your instruction).
5. **Supabase backup plan.** Supabase Pro retains 7 days of daily backups; Team retains 14 days; Enterprise up to 30. Confirm plan to state a specific period, or keep the general wording already in the privacy policy.
6. **OpenAI data-retention controls.** Confirm whether any org-level Zero Data Retention or Modified Abuse Monitoring is configured; the standard published default (up to 30-day abuse-monitoring retention, no training on API inputs) is assumed in all disclosures unless you confirm otherwise.

---

---

## 12. Final proposed answer sheet (for Google Play Console entry)

**Overview section**

- Does your app collect or share any of the required user data types? — **Yes**
- Data collected — **Yes**; Data shared — **No** (all identified transfers are to service providers; in-app battle visibility is not a third-party transfer — see §9)
- Encrypted in transit — **Yes**
- Deletion mechanism available — **Yes** (in-app account deletion; support-mediated external requests at `support@roastmeai.app`)

**Data types and per-type answers**

1. **Personal info → Name** — Collected. Ephemeral: No. Required. Purpose: App functionality. Encrypted in transit: Yes. Deletion: Yes.
2. **Personal info → Email address** — Collected. Ephemeral: No. Required. Purpose: App functionality. Encrypted: Yes. Deletion: Yes.
3. **Personal info → User IDs** — Collected. Ephemeral: No. Required. Purpose: App functionality. Encrypted: Yes. Deletion: Yes (app-side; RevenueCat-side persists — support request available).
4. **Personal info → Approximate location** — Collected (provider-derived IP country via RevenueCat SDK). Ephemeral: No. Required (RC SDK collection cannot be disabled). Purpose: Analytics. Encrypted: Yes. Deletion: Via support request.
5. **Financial info → Purchase history** — Collected. Ephemeral: No. Required (cannot be disabled — RevenueCat SDK). Purpose: App functionality, Analytics. Encrypted: Yes. Deletion: Partial — see §8.
6. **Photos and videos** — Collected. Ephemeral: No. Optional. Purpose: App functionality. Encrypted: Yes. Deletion: Yes.
7. **App activity → App interactions** — Collected. Ephemeral: No. Required. Purpose: App functionality. Encrypted: Yes. Deletion: Yes.
8. **App activity → Other user-generated content** — Collected. Ephemeral: No. Optional. Purpose: App functionality. Encrypted: Yes. Deletion: Yes.
9. **App activity → Other app activity (referrals)** — Collected. Ephemeral: No. Optional. Purpose: App functionality. Encrypted: Yes. Deletion: Partial — audit rows anonymised.
10. All other categories (Address, Phone, Other personal info beyond content, User payment info, Credit score, Health and fitness, Messages, Audio, Files and documents, Calendar, Contacts, In-app search history, Installed apps, Web browsing, Crash logs, Diagnostics, Other performance data, Device or other IDs) — **Not collected.**

*Prepared from repository evidence current as of this session. Report is advisory; the owner is responsible for final Play Console declarations.*
