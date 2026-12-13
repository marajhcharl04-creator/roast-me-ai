import { create } from 'zustand';
import { supabase } from '@/lib/supabase';
import { logInUser, logOutUser } from '@/lib/revenueCat';
import type { Profile, User } from '@/lib/types';

interface AuthState {
  user: User | null;
  profile: Profile | null;
  session: import('@supabase/supabase-js').Session | null;
  isGuest: boolean;
  isPasswordRecovery: boolean;    // true when a recovery link has been opened
  loading: boolean;
  error: string | null;
  initialized: boolean;

  initialize: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<{ error: string | null }>;
  signUp: (email: string, password: string, username: string) => Promise<{ error: string | null; needsLogin?: boolean }>;
  signInWithGoogle: () => Promise<{ error: string | null }>;
  signOut: () => Promise<void>;
  continueAsGuest: () => void;
  exitGuest: () => void;
  loadProfile: (userId?: string) => Promise<void>;
  resetPasswordForEmail: (email: string) => Promise<{ error: string | null }>;
  updatePassword: (newPassword: string) => Promise<{ error: string | null }>;
  clearPasswordRecovery: () => void;
}

function errorMessage(err: unknown): string {
  if (err && typeof err === 'object' && 'message' in err) {
    return String((err as { message: unknown }).message);
  }
  return 'An unexpected error occurred';
}

export const useAuthStore = create<AuthState>((set, get) => ({
  user: null,
  profile: null,
  session: null,
  isGuest: false,
  isPasswordRecovery: false,
  loading: false,
  error: null,
  initialized: false,

  initialize: async () => {
    set({ loading: true });
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error) throw error;

      const session = data.session;
      const user: User | null = session?.user
        ? {
            id: session.user.id,
            email: session.user.email ?? '',
            created_at: session.user.created_at ?? new Date().toISOString(),
          }
        : null;

      set({ session, user });

      if (user) {
        await get().loadProfile(user.id);
      }

      // Listen for auth changes — store the unsubscribe so we can call it
      // if initialize() is ever called again (dev fast-refresh, test remounts).
      const { data: { subscription: authSub } } = supabase.auth.onAuthStateChange((_event, newSession) => {
        const newUser: User | null = newSession?.user
          ? {
              id: newSession.user.id,
              email: newSession.user.email ?? '',
              created_at: newSession.user.created_at ?? new Date().toISOString(),
            }
          : null;
        set({ session: newSession, user: newUser });

        // PASSWORD_RECOVERY: a valid recovery link was opened.
        // Set the flag so the reset-password screen can detect it and
        // prevent access without a live recovery session.
        if (_event === 'PASSWORD_RECOVERY') {
          set({ isPasswordRecovery: true });
        }

        if (newUser) {
          get().loadProfile(newUser.id);
        } else {
          set({ profile: null });
        }
      });
      // Store for cleanup
      (get() as AuthState & { _authSub?: { unsubscribe: () => void } })._authSub?.unsubscribe?.();
      (get() as AuthState & { _authSub?: typeof authSub })._authSub = authSub;
    } catch (err) {
      set({ error: errorMessage(err) });
    } finally {
      set({ loading: false, initialized: true });
    }
  },

  signIn: async (email, password) => {
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) throw error;
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  signUp: async (email, password, username) => {
    set({ loading: true, error: null });
    try {
      // Ensure username is unique before signup
      const { data: existing } = await supabase
        .from('profiles')
        .select('username')
        .eq('username', username)
        .maybeSingle();
      if (existing) {
        throw new Error('Username already taken');
      }

      const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
          data: { username, display_name: username },
          // Supply the deep-link redirect so email confirmation opens the app
          // rather than Supabase's default Site URL (localhost:3000).
          // The scheme 'roastmeai' is registered in app.config.ts.
          emailRedirectTo: 'roastmeai://email-confirmation',
        },
      });
      if (error) throw error;

      // If email confirmation required, session will be null
      if (data.user && !data.session) {
        return { error: null, needsLogin: true };
      }
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  // ─── Google Sign-In ──────────────────────────────────────────────────────
  // Architecture:
  //   Web:     Supabase signInWithOAuth → browser redirect → PKCE callback
  //   Android: @react-native-google-signin/google-signin → ID token →
  //            Supabase signInWithIdToken (no browser needed, native sheet)
  //
  // The Web Client ID is a PUBLIC value (goes in EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID).
  // It is used by both platforms:
  //   - Web:     as the OAuth client
  //   - Android: as the serverClientId so Google issues an ID token
  //
  // The Google Client Secret NEVER leaves Supabase's server configuration.
  //
  // CONFIGURATION REQUIRED:
  //   Before this works you must:
  //   1. Create a Google Cloud project for Roast Me AI (separate from Berean).
  //   2. Create a Web OAuth client ID → paste into Supabase Auth → Google provider.
  //   3. Create an Android OAuth client ID with the app's SHA-1 fingerprint.
  //   4. Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID in .env.local and EAS environment.
  //   5. Enable Google provider in Supabase Dashboard.
  //   See GOOGLE_AUTH_SETUP.md for step-by-step instructions.
  signInWithGoogle: async () => {
    set({ loading: true, error: null });
    try {
      const { Platform } = await import('react-native');
      const webClientId = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;

      if (!webClientId) {
        throw new Error(
          'Google Sign-In is not configured. Set EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID.'
        );
      }

      if (Platform.OS === 'web') {
        // ── Web: browser-based OAuth with PKCE ──────────────────────────────
        const { error } = await supabase.auth.signInWithOAuth({
          provider: 'google',
          options: {
            redirectTo: `${process.env.EXPO_PUBLIC_SITE_URL ?? window.location.origin}/auth/callback`,
            queryParams: { access_type: 'offline', prompt: 'consent' },
          },
        });
        if (error) throw error;
        // Browser will redirect — control does not return here on success
        return { error: null };
      } else {
        // ── Native Android: Google Sign-In SDK → ID token → Supabase ────────
        const { GoogleSignin } = await import(
          '@react-native-google-signin/google-signin'
        );

        GoogleSignin.configure({
          // serverClientId is the Web Client ID — Google requires this to
          // issue an ID token that Supabase (the server) can verify.
          webClientId,
          // offlineAccess: false — we only need authentication, not API access
          offlineAccess: false,
        });

        // Check Play Services availability before trying to sign in
        await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });

        // Sign out of any stale Google session first (ensures fresh consent)
        await GoogleSignin.signOut();

        const userInfo = await GoogleSignin.signIn();

        // Extract ID token — required for signInWithIdToken
        // v13+ userInfo shape: { data: { idToken, user: {...} } }
        const idToken = userInfo?.data?.idToken ?? (userInfo as any)?.idToken;
        if (!idToken) {
          throw new Error('Google Sign-In did not return an ID token.');
        }

        const { error } = await supabase.auth.signInWithIdToken({
          provider: 'google',
          token: idToken,
          // nonce is NOT set here because we are not generating one on the
          // native side — Supabase's Google provider handles nonce validation
          // server-side. If you enable "Skip nonce check" in Supabase Dashboard
          // this is not needed; leave it unset for the standard flow.
        });
        if (error) throw error;

        // onAuthStateChange will fire and loadProfile will be called
        return { error: null };
      }
    } catch (err: unknown) {
      // Cancelled by user — not an error worth showing
      const isCancel =
        (err as any)?.code === 'SIGN_IN_CANCELLED' ||
        (err as any)?.code === 'IN_PROGRESS' ||
        (err as any)?.message?.toLowerCase().includes('cancel');
      if (isCancel) {
        set({ loading: false });
        return { error: null };
      }
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  signOut: async () => {    set({ loading: true });
    try {
      // Dissociate RevenueCat session before Supabase sign-out so the RC
      // anonymous user cannot be accidentally re-associated on next login.
      await logOutUser();
      await supabase.auth.signOut();
    } finally {
      set({ user: null, profile: null, session: null, isGuest: false, loading: false });
    }
  },

  continueAsGuest: () => {
    set({ isGuest: true, initialized: true });
  },

  exitGuest: () => {
    set({ isGuest: false });
  },

  loadProfile: async (userId) => {
    const id = userId ?? get().user?.id;
    if (!id) return;
    try {
      const { data, error } = await supabase
        .from('profiles')
        .select('*')
        .eq('id', id)
        .single();
      if (error) throw error;
      const profile = data as Profile;
      set({ profile });

      // Identify the user to RevenueCat using their Supabase UUID.
      // This ensures RevenueCat webhook events can be matched back to the
      // correct Supabase user record.
      await logInUser(id);

      // P1-B: sign out banned users immediately on profile load.
      // The Edge Function already blocks banned users server-side; this
      // client-side check ensures they cannot browse the app via an
      // existing session.
      if (profile?.is_banned) {
        console.warn('[Auth] Account is banned — signing out.');
        await get().signOut();
      }
    } catch (err) {
      console.warn('[Auth] Failed to load profile:', errorMessage(err));
    }
  },

  // ─── Password reset ──────────────────────────────────────────────────────

  resetPasswordForEmail: async (email) => {
    set({ loading: true, error: null });
    try {
      // On native Android/iOS, the recovery link must use the custom scheme so
      // the OS opens the app. expo-linking then passes the URL to the app and
      // we extract the token fragment manually (see app/(auth)/reset-password.tsx).
      //
      // On web, Supabase appends the token hash to the site URL. The supabase
      // client has detectSessionInUrl: true which handles extraction automatically.
      //
      // EXPO_PUBLIC_SITE_URL must be set to your production domain in the
      // deployment environment (EAS secrets / Vercel env vars) so that
      // password-reset email links redirect to the correct host.
      // Falls back to localhost for local development only.
      const { Platform } = await import('react-native');
      const redirectTo = Platform.OS === 'web'
        ? `${process.env.EXPO_PUBLIC_SITE_URL ?? 'http://localhost:8081'}/reset-password`
        : 'roastmeai://reset-password';

      const { error } = await supabase.auth.resetPasswordForEmail(email, {
        redirectTo,
      });
      if (error) throw error;
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  updatePassword: async (newPassword) => {
    set({ loading: true, error: null });
    try {
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      // Clear the recovery flag — session is now a normal authenticated session.
      set({ isPasswordRecovery: false });
      return { error: null };
    } catch (err) {
      const msg = errorMessage(err);
      set({ error: msg });
      return { error: msg };
    } finally {
      set({ loading: false });
    }
  },

  clearPasswordRecovery: () => {
    set({ isPasswordRecovery: false });
  },
}));

// Selector hook
export function useAuth() {
  return useAuthStore();
}
