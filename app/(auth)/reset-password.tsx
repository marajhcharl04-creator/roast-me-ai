/**
 * reset-password.tsx
 *
 * This screen is reached when a user opens a Supabase password-recovery link.
 *
 * NATIVE (Android/iOS — implicit flow):
 *   The recovery link format is:
 *     roastmeai://reset-password#access_token=TOKEN&refresh_token=RT&type=recovery
 *
 *   supabase-js v2 cannot auto-process this on React Native because
 *   `_getSessionFromURL` requires a browser (`window`/`document`).
 *   We must:
 *     1. Intercept the URL with expo-linking.
 *     2. Parse the hash fragment manually to extract access_token + refresh_token.
 *     3. Call supabase.auth.setSession({ access_token, refresh_token }).
 *     4. The onAuthStateChange listener in useAuth fires with 'PASSWORD_RECOVERY',
 *        setting isPasswordRecovery = true.
 *
 * WEB:
 *   supabase-js detects the token hash in the URL automatically because
 *   `detectSessionInUrl: true` is set in lib/supabase.ts.
 *   onAuthStateChange fires with 'PASSWORD_RECOVERY' automatically.
 *   No manual URL parsing needed.
 *
 * DIRECT ACCESS (no recovery session):
 *   If the screen is opened directly (bookmarked, typed, shared),
 *   no PASSWORD_RECOVERY event fires. The screen redirects to login.
 *
 * EXPIRED / INVALID TOKEN:
 *   setSession() returns an error if the token is invalid or expired.
 *   The screen shows a clear error and a link to request a new reset email.
 */
import { useEffect, useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Linking from 'expo-linking';
import { useAuth } from '@/hooks/useAuth';
import { supabase } from '@/lib/supabase';

/**
 * Parse key=value pairs from a URL hash fragment.
 * Input:  '#access_token=abc&refresh_token=xyz&type=recovery'
 * Output: { access_token: 'abc', refresh_token: 'xyz', type: 'recovery' }
 */
function parseHashFragment(url: string): Record<string, string> {
  const hashIndex = url.indexOf('#');
  if (hashIndex === -1) return {};
  const fragment = url.slice(hashIndex + 1);
  const params: Record<string, string> = {};
  for (const pair of fragment.split('&')) {
    const eqIdx = pair.indexOf('=');
    if (eqIdx === -1) continue;
    const key = decodeURIComponent(pair.slice(0, eqIdx));
    const val = decodeURIComponent(pair.slice(eqIdx + 1));
    params[key] = val;
  }
  return params;
}

export default function ResetPasswordScreen() {
  const router = useRouter();
  const { isPasswordRecovery, updatePassword, clearPasswordRecovery, loading } = useAuth();

  const [sessionReady, setSessionReady] = useState(false);
  const [sessionError, setSessionError] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    // On web, supabase-js handles detectSessionInUrl automatically.
    // onAuthStateChange fires PASSWORD_RECOVERY, isPasswordRecovery becomes true.
    // We just watch for it.
    if (Platform.OS === 'web') {
      // Give supabase-js a moment to process the URL hash
      const timer = setTimeout(() => {
        if (!isPasswordRecovery) {
          // No recovery event after 3s — no valid token in URL
          setSessionError(
            'This password reset link is invalid or has expired. Please request a new one.'
          );
        } else {
          setSessionReady(true);
        }
      }, 3000);
      return () => clearTimeout(timer);
    }

    // On native: extract token from the deep link URL manually.
    const processNativeURL = async (url: string | null) => {
      if (!url) {
        setSessionError(
          'No recovery link detected. Please use the link from your email.'
        );
        return;
      }

      const params = parseHashFragment(url);

      // Verify this is a recovery link (not some other deep link type)
      if (params.type !== 'recovery') {
        setSessionError(
          'This link is not a password reset link. Please use the link from your password reset email.'
        );
        return;
      }

      const { access_token, refresh_token } = params;
      if (!access_token || !refresh_token) {
        setSessionError(
          'This password reset link is incomplete. Please request a new one.'
        );
        return;
      }

      // Establish the recovery session using the token from the link.
      // supabase.auth.setSession will fire onAuthStateChange('PASSWORD_RECOVERY')
      // which sets isPasswordRecovery = true in useAuth.
      const { error } = await supabase.auth.setSession({
        access_token,
        refresh_token,
      });

      if (error) {
        // Token expired or invalid
        setSessionError(
          `This password reset link has expired or is invalid. Please request a new one. (${error.message})`
        );
        return;
      }

      setSessionReady(true);
    };

    // Check if the app was opened via a deep link (cold start)
    Linking.getInitialURL().then(processNativeURL).catch(() => {
      setSessionError('Failed to read the recovery link. Please try again.');
    });

    // Also listen for links when the app is already open (warm start)
    const subscription = Linking.addEventListener('url', (event) => {
      processNativeURL(event.url);
    });

    return () => subscription.remove();
  }, []);

  // Once isPasswordRecovery is set by onAuthStateChange (web path),
  // mark the session as ready.
  useEffect(() => {
    if (isPasswordRecovery && !sessionReady && !sessionError) {
      setSessionReady(true);
    }
  }, [isPasswordRecovery]);

  const handleUpdatePassword = async () => {
    setLocalError(null);

    if (!newPassword) {
      setLocalError('Please enter a new password.');
      return;
    }
    if (newPassword.length < 8) {
      setLocalError('Password must be at least 8 characters.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setLocalError('Passwords do not match.');
      return;
    }

    const { error } = await updatePassword(newPassword);
    if (error) {
      setLocalError(error);
    } else {
      setSuccess(true);
      // Brief delay then navigate to the app.
      // useEffect handles the actual navigation so it can be cleaned up if
      // the component unmounts before the timer fires.
    }
  };

  // Navigate after showing success state briefly
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => router.replace('/(tabs)'), 1500);
    return () => clearTimeout(t);
  }, [success]);

  // ── Success state ────────────────────────────────────────────────────────
  if (success) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centreWrap}>
          <Text style={styles.successEmoji}>✅</Text>
          <Text style={styles.successTitle}>Password updated!</Text>
          <Text style={styles.successText}>Taking you back to the app…</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ── Session error (expired / invalid / no token) ─────────────────────────
  if (sessionError) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centreWrap}>
          <Text style={styles.errorEmoji}>⚠️</Text>
          <Text style={styles.errorTitle}>Link expired or invalid</Text>
          <Text style={styles.errorBody}>{sessionError}</Text>
          <TouchableOpacity
            style={[styles.btn, styles.btnPrimary]}
            onPress={() => router.replace('/(auth)/forgot-password')}
            accessibilityRole="button"
          >
            <Text style={styles.btnPrimaryText}>Request New Link</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.secondaryBtn}
            onPress={() => router.replace('/(auth)/login')}
          >
            <Text style={styles.secondaryBtnText}>Back to Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  // ── Loading / waiting for session ────────────────────────────────────────
  if (!sessionReady) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centreWrap}>
          <ActivityIndicator color="#FF6B2B" size="large" />
          <Text style={styles.loadingText}>Verifying reset link…</Text>
        </View>
      </SafeAreaView>
    );
  }

  // ── Password form ─────────────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          <View style={styles.header}>
            <Text style={styles.title}>Set New Password</Text>
            <Text style={styles.subtitle}>Choose a strong password for your account.</Text>
          </View>

          <View style={styles.form}>
            <Text style={styles.label}>New Password</Text>
            <TextInput
              style={styles.input}
              placeholder="8+ characters"
              placeholderTextColor="#9CA3AF"
              value={newPassword}
              onChangeText={setNewPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="new-password"
              autoFocus
            />

            <Text style={styles.label}>Confirm New Password</Text>
            <TextInput
              style={styles.input}
              placeholder="Repeat password"
              placeholderTextColor="#9CA3AF"
              value={confirmPassword}
              onChangeText={setConfirmPassword}
              secureTextEntry
              autoCapitalize="none"
            />

            {localError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{localError}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.btn, styles.btnPrimary, loading && styles.btnDisabled]}
              onPress={handleUpdatePassword}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Update password"
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnPrimaryText}>Update Password</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  flex: { flex: 1 },
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 32, paddingBottom: 32 },
  header: { marginBottom: 32 },
  title: { fontSize: 28, fontWeight: '800', color: '#FFFFFF' },
  subtitle: { fontSize: 14, color: '#9CA3AF', marginTop: 6, lineHeight: 20 },
  form: { width: '100%' },
  label: { fontSize: 13, fontWeight: '600', color: '#9CA3AF', marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: '#1A1A1A',
    color: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  errorBox: {
    marginTop: 12,
    backgroundColor: '#3A1515',
    borderRadius: 8,
    padding: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 14 },
  btn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  btnPrimary: { backgroundColor: '#FF6B2B' },
  btnPrimaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
  btnDisabled: { opacity: 0.6 },
  centreWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  loadingText: { color: '#9CA3AF', marginTop: 16, fontSize: 15 },
  errorEmoji: { fontSize: 48, marginBottom: 12 },
  errorTitle: { fontSize: 22, fontWeight: '800', color: '#FFFFFF', marginBottom: 10 },
  errorBody: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', lineHeight: 20, marginBottom: 28 },
  successEmoji: { fontSize: 56, marginBottom: 16 },
  successTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 8 },
  successText: { color: '#9CA3AF', fontSize: 15 },
  secondaryBtn: { marginTop: 16, paddingVertical: 8 },
  secondaryBtnText: { color: '#9CA3AF', fontSize: 14 },
});
