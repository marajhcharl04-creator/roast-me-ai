# Roast Me AI — Google Authentication Setup

This guide covers the external configuration you must complete before Google
Sign-In is active. The application code is already implemented.

---

## Architecture summary

| Platform | Flow | Library |
|---|---|---|
| **Web** | `signInWithOAuth` → browser redirect → PKCE code exchange | Supabase JS + `expo-web-browser` |
| **Android** | Native Google Sign-In sheet → ID token → `signInWithIdToken` | `@react-native-google-signin/google-signin` |

The Google **Client Secret** is stored only in Supabase's server configuration.
It never enters the app bundle or any public environment variable.

The **Web Client ID** (`EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID`) is public — it
identifies the OAuth client to Google but cannot be used to impersonate your
app without the secret.

---

## Step 1 — Create a Google Cloud project for Roast Me AI

1. Go to https://console.cloud.google.com
2. Click the project picker → **New Project**
3. Name: `Roast Me AI`  (keep it separate from any other project)
4. Click **Create**

---

## Step 2 — Configure the OAuth consent screen

1. In the left menu: **APIs & Services → OAuth consent screen**
2. User type: **External**
3. App name: `Roast Me AI`
4. User support email: your email
5. App logo: optional (adds branding to the consent screen)
6. Developer contact: your email
7. **Scopes** — click *Add or Remove Scopes* and confirm only these are selected:
   - `openid`
   - `.../auth/userinfo.email`
   - `.../auth/userinfo.profile`
   
   Do not add any other scopes.
8. Save and continue through all steps.

---

## Step 3 — Create the Web OAuth client ID

1. **APIs & Services → Credentials → + Create Credentials → OAuth client ID**
2. Application type: **Web application**
3. Name: `Roast Me AI Web`
4. **Authorized JavaScript origins:**
   - `https://gdzqnnvxyhblbvkrdjeh.supabase.co`
   - `http://localhost:8081` (local dev)
   - Your production domain (e.g. `https://roastme.app`) once deployed
5. **Authorized redirect URIs** — add the Supabase callback URL:
   - Go to: https://supabase.com/dashboard/project/gdzqnnvxyhblbvkrdjeh/auth/providers
   - Click **Google** to expand it
   - Copy the **Callback URL** shown there (it looks like
     `https://gdzqnnvxyhblbvkrdjeh.supabase.co/auth/v1/callback`)
   - Paste it into the Authorized redirect URIs field
   - Also add: `http://localhost:8081/auth/callback` for local dev
6. Click **Create**
7. **Copy the Client ID** (ends in `.apps.googleusercontent.com`) and **Client Secret**

---

## Step 4 — Configure Supabase Google provider

1. Go to https://supabase.com/dashboard/project/gdzqnnvxyhblbvkrdjeh/auth/providers
2. Find **Google** and click to expand
3. Toggle **Enable Sign in with Google** → ON
4. Paste the **Client ID** (Web) into *Client ID*
5. Paste the **Client Secret** into *Client Secret*
6. Leave *Skip nonce check* OFF (Android nonce handling is managed by the library)
7. Click **Save**

---

## Step 5 — Set the environment variable

Add to your `.env.local` (never commit this file):

```
EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID=YOUR_WEB_CLIENT_ID.apps.googleusercontent.com
```

Add the same variable to EAS for development and preview builds:

```bash
eas env:create --environment development \
  --name EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID \
  --value "YOUR_WEB_CLIENT_ID.apps.googleusercontent.com" \
  --type string --visibility plaintext

eas env:create --environment preview \
  --name EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID \
  --value "YOUR_WEB_CLIENT_ID.apps.googleusercontent.com" \
  --type string --visibility plaintext
```

---

## Step 6 — Android OAuth client ID and SHA-1 fingerprints

Google's Android OAuth client needs the SHA-1 of the signing certificate used
to build the APK. You need **two fingerprints**:

### A. Development (EAS development build)

```bash
eas credentials --platform android
```

Select the **development** profile → view the keystore → note the SHA-1.

Alternatively, generate a local debug keystore fingerprint:

```bash
keytool -list -v -keystore ~/.android/debug.keystore -alias androiddebugkey \
  -storepass android -keypass android 2>/dev/null | grep "SHA1:"
```

### B. Production (EAS production build)

```bash
eas credentials --platform android
```

Select the **production** profile to view or generate the keystore → note the SHA-1.

### C. Register each fingerprint in Google Cloud

For **each** SHA-1:

1. **APIs & Services → Credentials → + Create Credentials → OAuth client ID**
2. Application type: **Android**
3. Package name: `com.roastmeai.app`
4. SHA-1: paste the fingerprint
5. Click **Create**
6. **Copy the Android Client ID**

### D. Register Android Client IDs in Supabase

1. Return to the Supabase Google provider settings
2. In the **Client IDs** field (separate from Web Client ID), add the
   Android Client IDs separated by commas
3. The Web Client ID must come **first** in the list

---

## Step 7 — Supabase Redirect URL allowlist

1. Go to https://supabase.com/dashboard/project/gdzqnnvxyhblbvkrdjeh/auth/url-configuration
2. Under **Redirect URLs**, add:
   - `roastmeai://` (Android deep-link scheme)
   - `https://YOUR_PRODUCTION_DOMAIN/auth/callback`
   - `http://localhost:8081/auth/callback` (local dev)

---

## Step 8 — EAS development build (required for native testing)

Expo Go does not support native Google Sign-In. You must use a development build.

```bash
# Do NOT start this without approval
eas build --profile development --platform android
```

After the build installs on your device, test:
1. Tap "Continue with Google" on the login screen
2. The native Google account picker appears
3. Select your account
4. App navigates to the main tabs

---

## Checklist before testing

- [ ] Google Cloud project created (Roast Me AI, separate from Berean)
- [ ] OAuth consent screen configured with minimal scopes
- [ ] Web OAuth client ID created with correct callback URL
- [ ] Supabase Google provider enabled with Web Client ID + Secret
- [ ] `EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID` set in `.env.local`
- [ ] Android SHA-1 fingerprint(s) obtained
- [ ] Android OAuth client ID(s) created and added to Supabase
- [ ] Redirect URLs added to Supabase allowlist
- [ ] EAS development build installed on test device

---

## Account integrity notes

- Google Sign-In creates or retrieves the Supabase user via the Google email.
- The existing `handle_new_user` trigger runs automatically on first sign-in,
  creating a profile and free subscription with 25 starter credits.
- No Pro status is granted, no extra credits are awarded.
- If a user signed up with email/password using the same address, Supabase will
  link the accounts automatically (same email = same user). Their existing
  credits, roast history and battles are preserved.
- Guest sessions are independent and are not merged with a Google account.
  When a guest taps "Continue with Google", they sign in as that Google user;
  guest data (which was never persisted) is not transferred.
