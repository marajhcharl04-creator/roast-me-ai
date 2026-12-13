/**
 * OAuth callback route — web only.
 *
 * After the user completes Google Sign-In on web, Supabase redirects back to
 * this route with either:
 *   - A PKCE code (?code=...) that must be exchanged for a session, or
 *   - A fragment (#access_token=...) from the implicit flow.
 *
 * The Supabase client's detectSessionInUrl: true handles the fragment case
 * automatically in lib/supabase.ts. This component handles the PKCE code case
 * and shows a loading/error state while the exchange happens.
 *
 * Deep-link return for native (Android): handled by Expo Linking + the
 * onAuthStateChange listener in useAuth. This file is never rendered on native.
 */

import { useEffect, useState } from 'react';
import { View, Text, ActivityIndicator, StyleSheet } from 'react-native';
import { useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';

export default function AuthCallbackScreen() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Supabase can return the session in two ways after OAuth:
    //
    // 1. PKCE flow: ?code=... in the query string → we call exchangeCodeForSession
    // 2. Implicit flow: #access_token=... in the hash → Supabase's detectSessionInUrl
    //    processes this automatically and fires onAuthStateChange SIGNED_IN
    //
    // We handle both here.

    const params = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams('');
    const code = params.get('code');

    if (code) {
      // PKCE — exchange the code explicitly
      supabase.auth.exchangeCodeForSession(code)
        .then(({ error }) => {
          if (error) {
            setError('Authentication failed. Please try again.');
          } else {
            router.replace('/(tabs)');
          }
        })
        .catch(() => {
          setError('Authentication failed. Please try again.');
        });
    } else {
      // Implicit / hash flow — Supabase processes the hash automatically.
      // Poll the session briefly; if detectSessionInUrl handled it already
      // the session will appear within a tick or two.
      let attempts = 0;
      const poll = setInterval(async () => {
        attempts++;
        const { data } = await supabase.auth.getSession();
        if (data.session) {
          clearInterval(poll);
          router.replace('/(tabs)');
        } else if (attempts >= 20) {
          // 10 seconds with no session — something went wrong
          clearInterval(poll);
          setError('Sign-in timed out. Please try again.');
        }
      }, 500);
      return () => clearInterval(poll);
    }
  }, []);

  if (error) {
    return (
      <View style={styles.container}>
        <Text style={styles.errorEmoji}>⚠️</Text>
        <Text style={styles.errorText}>{error}</Text>
        <Text
          style={styles.link}
          onPress={() => router.replace('/(auth)/login')}
        >
          Back to Sign In
        </Text>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color="#FF6B2B" />
      <Text style={styles.loadingText}>Signing you in…</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#0F0F0F',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 32,
  },
  loadingText: { color: '#9CA3AF', fontSize: 15, marginTop: 16 },
  errorEmoji: { fontSize: 48, marginBottom: 12 },
  errorText: { color: '#FF8888', fontSize: 15, textAlign: 'center', marginBottom: 24 },
  link: { color: '#FF6B2B', fontSize: 15, fontWeight: '600' },
});
