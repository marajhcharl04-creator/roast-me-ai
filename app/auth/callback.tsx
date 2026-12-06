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
    // On web, the Supabase client with detectSessionInUrl: true will
    // automatically parse the URL hash/code and emit SIGNED_IN via
    // onAuthStateChange. The _layout.tsx listener will then route to (tabs).
    //
    // However, if the PKCE code is present in the query string (not hash),
    // we must exchange it explicitly.
    const url = typeof window !== 'undefined' ? window.location.href : '';
    const params = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams('');
    const code = params.get('code');

    if (code) {
      supabase.auth.exchangeCodeForSession(code).then(({ error }) => {
        if (error) {
          setError('Authentication failed. Please try again.');
        }
        // onAuthStateChange → _layout.tsx will route to (tabs) on success
      });
    }
    // If no code, Supabase's detectSessionInUrl handles the hash fragment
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
